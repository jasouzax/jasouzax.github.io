import { test, expect, type Page } from "./desk_fixture.ts"
import { readFile } from "node:fs/promises"
async function audio_bridge(page: Page, path = "/desk"): Promise<void> {
    const pcm = Buffer.alloc(9600)
    for (let frame = 0; frame < 2400; frame++) { const sample = Math.round(2000 * Math.sin(2 * Math.PI * 440 * frame / 48000)); pcm.writeInt16LE(sample, frame * 4); pcm.writeInt16LE(sample, frame * 4 + 2) }
    await page.addInitScript(data => {
        let reads = 0, stopped = false
        const pending: number[] = [], session = "12345678-1234-4234-8234-123456789abc"
        ;(window as any).nativeAudioCalls = []
        const reply = (id: number, result: unknown) => window.postMessage({ channel: "jazu-host", direction: "to_page", message: { type: "desktop_result", id, result } }, location.origin)
        window.addEventListener("message", event => {
            if (event.source !== window || event.data?.channel !== "jazu-host" || event.data.direction !== "to_host" || event.data.message?.type !== "desktop") return
            const { id, request } = event.data.message
            ;(window as any).nativeAudioCalls.push(request)
            if (request.op === "info") reply(id, { platform: "linux", home: "/", root: "/", user: "tester", wm: null, audio: false, audio_capture: true, input: false })
            else if (request.op === "fs") reply(id, request.request.op === "list" ? { op: "list", entries: [] } : { op: "stat", stat: { kind: "directory", size: 0, mtime: 0 } })
            else if (request.op === "audio_start") {
                if ((window as any).rejectNextCapture) { (window as any).rejectNextCapture = false; window.postMessage({ channel: "jazu-host", direction: "to_page", message: { type: "desktop_result", id, error: { message: "Fixture capture unavailable", code: "EIO" } } }, location.origin); return }
                reads = 0; stopped = false; reply(id, { id: session, source: request.source, sample_rate: 48000, channels: 2, sample_format: "s16le" })
            }
            else if (request.op === "audio_read") { if (reads++ === 0) reply(id, { id: session, data, ended: false }); else if (stopped) reply(id, { id: session, data: "", ended: true }); else pending.push(id) }
            else if (request.op === "audio_stop") { stopped = true; reply(id, {}); for (const key of pending.splice(0)) reply(key, { id: session, data, ended: true }) }
            else reply(id, {})
        })
    }, pcm.toString("base64"))
    await page.goto(path)
    await page.evaluate(() => window.postMessage({ channel: "jazu-host", direction: "to_page", message: { type: "hello", extension: "electron" } }, location.origin))
    await expect(page.locator("[data-native-desktop]")).toHaveCount(1)
    await page.locator("#head_menu > summary").click()
    const files = page.locator('.desk_side_tabs_drop[data-path="file:///"]')
    if (await files.getAttribute("open") === null) await files.locator(":scope > summary").click()
    await page.locator("[data-native-desktop] > summary").click()
}
test("explicit native recording produces a standard stereo WAV and releases capture on Stop", async ({ page }) => {
    await audio_bridge(page)
    const recorder = page.getByRole("group", { name: "Audio recording" })
    await recorder.getByRole("button", { name: "Record audio", exact: true }).click()
    await expect(recorder.getByRole("status")).toContainText("Recording system output")
    await recorder.getByRole("button", { name: "Stop recording", exact: true }).click()
    const download = recorder.getByRole("link", { name: "Download recording" })
    await expect(download).toBeVisible()
    const saved = page.waitForEvent("download"); await download.click()
    const path = await (await saved).path()
    const file = await readFile(path!)
    const decoded = await page.evaluate(async data => {
        const bytes = Uint8Array.from(atob(data), value => value.charCodeAt(0)).buffer
        const context = new OfflineAudioContext(2, 4800, 48000), audio = await context.decodeAudioData(bytes)
        return { channels: audio.numberOfChannels, rate: audio.sampleRate, frames: audio.length, signal: audio.getChannelData(0).some(value => Math.abs(value) > 0.01) }
    }, file.toString("base64"))
    expect(decoded).toEqual({ channels: 2, rate: 48000, frames: 4800, signal: true })
    expect(await download.getAttribute("download")).toBe("system-recording.wav")
    await expect(recorder.getByRole("button", { name: "Record audio", exact: true })).toBeEnabled()
    const previous = await download.getAttribute("href")
    await page.evaluate(() => { (window as any).rejectNextCapture = true })
    await recorder.getByRole("button", { name: "Record audio", exact: true }).click()
    await expect(recorder.getByRole("status")).toHaveText("Fixture capture unavailable")
    await expect(download).toHaveAttribute("href", previous!)
})
test("microphone capture is explicitly selected", async ({ page }) => {
    await audio_bridge(page)
    const recorder = page.getByRole("group", { name: "Audio recording" })
    await recorder.getByLabel("Audio source").selectOption("microphone")
    await recorder.getByRole("button", { name: "Record audio", exact: true }).click()
    await expect(recorder.getByRole("status")).toContainText("Recording microphone")
    expect(await page.evaluate(() => (window as any).nativeAudioCalls.find((r: any) => r.op === "audio_start").source)).toBe("microphone")
    await recorder.getByRole("button", { name: "Stop recording", exact: true }).click()
    await expect(recorder.getByRole("link", { name: "Download recording" })).toHaveAttribute("download", "microphone-recording.wav")
})

test("leaving the desktop stops its recording and discards the unsaved download", async ({ page }) => {
    await audio_bridge(page)
    const recorder = page.getByRole("group", { name: "Audio recording" })
    await recorder.getByRole("button", { name: "Record audio", exact: true }).click()
    await expect(recorder.getByRole("status")).toContainText("Recording system output")
    await page.getByTitle("Site pages", { exact: true }).click()
    await page.locator('a[href="/projects"]:visible').first().click()
    await expect(page).toHaveURL(/\/projects\/?$/)
    await expect.poll(() => page.evaluate(() => (window as any).nativeAudioCalls.filter((r: any) => r.op === "audio_stop").length)).toBeGreaterThan(0)
    await expect(page.locator("[data-native-desktop]")).toHaveCount(0)
    await expect(page.getByRole("link", { name: "Download recording" })).toHaveCount(0)
})

test("Japanese native controls use the authored translations throughout recording", async ({ page }) => {
    await audio_bridge(page, "/ja/desk")
    await expect(page.locator("[data-native-desktop] > summary")).toHaveText("このコンピューター")
    const recorder = page.getByRole("group", { name: "録音", exact: true })
    await recorder.getByLabel("音源").selectOption("microphone")
    await recorder.getByRole("button", { name: "録音を開始", exact: true }).click()
    await expect(recorder.getByRole("status")).toContainText("マイクを録音中")
    await recorder.getByRole("button", { name: "録音を停止", exact: true }).click()
    await expect(recorder.getByRole("link", { name: "録音をダウンロード" })).toBeVisible()
    await expect(recorder.getByRole("status")).toHaveText("0.1 秒を録音しました")
})
