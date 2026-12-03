import { PDFDocument } from "pdf-lib"
import { readFile } from "node:fs/promises"
import { test, expect } from "./desk_fixture.ts"

test("image editor route opens a live split and applies crop, flip and size", async ({ page }) => {
    await page.goto("/desk/image-editor")
    await expect(page.locator(".desk_wbox")).toHaveCount(2)
    const png = await page.evaluate(() => { const canvas = document.createElement("canvas"); canvas.width = 20; canvas.height = 10; return canvas.toDataURL().split(",")[1] })
    const parent = page.locator(".desk_wbox").first(), child = page.locator(".desk_wbox").nth(1)
    await parent.locator('input[type="file"]').setInputFiles({ name: "sample.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") })
    const form = child.getByRole("form", { name: "Media editor" })
    await expect(form).toBeVisible()
    await form.locator('[name="image_crop"]').fill("0,0,10,10")
    await form.locator('[name="image_width"]').fill("30")
    await form.locator('[name="image_flip"]').fill("horizontal")
    await form.getByRole("button", { name: "Apply edits" }).click()
    await expect.poll(() => child.locator("img").evaluate(async image => { await (image as HTMLImageElement).decode(); return [(image as HTMLImageElement).naturalWidth, (image as HTMLImageElement).naturalHeight] })).toEqual([30, 30])
    await expect(parent.locator("img")).toHaveJSProperty("naturalWidth", 20)
})

test("PDF merge has two inputs and one output that follows replacement input", async ({ page }) => {
    await page.goto("/desk/pdf-merge")
    await expect(page.locator(".desk_wbox")).toHaveCount(3)
    const inputs = page.locator(".desk_wbox"), output = inputs.nth(2)
    for (let i = 0; i < 2; i++) {
        const pdf = await PDFDocument.create(); pdf.addPage([100 + i * 100, 300])
        await inputs.nth(i).locator('input[type="file"]').setInputFiles({ name: `input${i}.pdf`, mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) })
    }
    await expect(output.locator('[data-pdf-ready="true"]')).toBeVisible()
    const pending = page.waitForEvent("download")
    await output.getByRole("link", { name: "Download PDF", exact: true }).click()
    const pdf = await PDFDocument.load(await readFile((await (await pending).path())!))
    expect(pdf.getPages().map(page => page.getWidth())).toEqual([100, 200])
    const replacement = await PDFDocument.create(); replacement.addPage([450, 500])
    await page.evaluate(async bytes => {
        const handle = await (await navigator.storage.getDirectory()).getFileHandle("replacement.pdf", { create: true }), writer = await handle.createWritable()
        await writer.write(new Uint8Array(bytes)); await writer.close()
    }, Array.from(await replacement.save()))
    const old_url = await output.getByRole("link", { name: "Download PDF", exact: true }).getAttribute("href")
    const path = inputs.nth(1).locator(".desk_wbox_head_path")
    await path.fill("file:///home/user/replacement.pdf"); await path.press("Enter")
    await expect(output.locator('[data-pdf-ready="true"]')).toBeVisible()
    await expect(output.getByRole("link", { name: "Download PDF", exact: true })).not.toHaveAttribute("href", old_url!)
    const updated = page.waitForEvent("download")
    await output.getByRole("link", { name: "Download PDF", exact: true }).click()
    const next = await PDFDocument.load(await readFile((await (await updated).path())!))
    expect(next.getPages().map(page => page.getWidth())).toEqual([100, 450])
})

test("real FFmpeg converts WAV to MP3 with encoded audio bytes", async ({ page }) => {
    test.setTimeout(120000)
    await page.addInitScript(() => {
        const create = URL.createObjectURL.bind(URL)
        URL.createObjectURL = blob => {
            if (blob instanceof Blob && blob.type === "audio/mpeg") (window as any).convertedAudio = blob
            return create(blob)
        }
    })
    await page.goto("/desk/wav-to-mp3")
    const wav = Buffer.alloc(44 + 8000 * 2)
    wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(16000, 40)
    await page.locator('.desk_wbox input[type="file"]').first().setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: wav })
    const child = page.locator(".desk_wbox").nth(1)
    await expect(child).toHaveAttribute("data-converted", "ffmpeg-wav-mp3", { timeout: 90000 })
    await expect(child.locator("audio")).toHaveJSProperty("readyState", 4)
    const result = await page.evaluate(async () => {
        const blob = (window as any).convertedAudio as Blob, bytes = new Uint8Array(await blob.arrayBuffer())
        return { mime: blob.type, size: bytes.length, riff: new TextDecoder().decode(bytes.slice(0, 4)) }
    })
    expect(result.mime).toBe("audio/mpeg"); expect(result.size).toBeGreaterThan(100); expect(result.riff).not.toBe("RIFF")
})

test("network route maps default router and computer and persists Internet setting", async ({ page }) => {
    await page.goto("/desk/network")
    await expect(page.locator(".desk")).toHaveAttribute("data-display-mode", "map")
    await expect(page.locator(".desk_map_view")).toContainText("Computer 1")
    await expect(page.locator(".desk_map_view")).toContainText("192.168.1.2")
    await page.locator("#head_menu > summary").click()
    const router = page.locator('[data-router-id="router-1"]')
    await router.getByLabel("Internet", { exact: true }).uncheck()
    await router.getByRole("button", { name: "Apply router", exact: true }).click()
    await expect(router.locator(":scope > details > p")).toContainText("Internet: disabled")
    await page.reload()
    await page.locator("#head_menu > summary").click()
    await expect(router.getByLabel("Internet", { exact: true })).not.toBeChecked()
})

test("video trimmer transcodes real WebM frames to a trimmed MP4", async ({ page }) => {
    test.setTimeout(120000)
    await page.goto("/desk/video-trimmer")
    const bytes = await page.evaluate(async () => {
        const canvas = document.createElement("canvas"); canvas.width = 64; canvas.height = 64
        const context = canvas.getContext("2d")!, stream = canvas.captureStream(10)
        const chunks: Blob[] = [], recorder = new MediaRecorder(stream, { mimeType: "video/webm" })
        recorder.ondataavailable = event => chunks.push(event.data)
        const complete = new Promise<Blob>(resolve => { recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" })) })
        let frame = 0
        const timer = setInterval(() => { context.fillStyle = `rgb(${++frame * 20},0,0)`; context.fillRect(0, 0, 64, 64) }, 100)
        recorder.start(); await new Promise(resolve => setTimeout(resolve, 1200)); recorder.stop()
        const blob = await complete; clearInterval(timer); stream.getTracks().forEach(track => track.stop())
        return Array.from(new Uint8Array(await blob.arrayBuffer()))
    })
    await page.locator('.desk_wbox input[type="file"]').first().setInputFiles({ name: "frames.webm", mimeType: "video/webm", buffer: Buffer.from(bytes) })
    const child = page.locator(".desk_wbox").nth(1), form = child.getByRole("form", { name: "Media editor" })
    await expect(form).toBeVisible({ timeout: 60000 })
    await page.locator(".desk_wbox").first().locator("video").dispatchEvent("error")
    await expect(page.locator(".desk_wbox").first().getByRole("status")).toContainText("Preview unavailable")
    await form.locator('[name="media_start"]').fill("0.2")
    await form.locator('[name="media_duration"]').fill("0.4")
    await form.getByRole("button", { name: "Apply edits" }).click()
    await expect.poll(() => child.locator("video").evaluate(video => (video as HTMLVideoElement).duration), { timeout: 60000 }).toBeLessThan(0.6)
    await expect(child).toHaveAttribute("data-converted", "ffmpeg-webm-mp4")
})

test("Python route uses temporary code and reruns unsaved source with real CPython", async ({ page }) => {
    test.setTimeout(180000)
    await page.goto("/desk/python")
    const parent = page.locator(".desk_wbox").first(), output = page.locator(".desk_wbox").nth(1)
    await expect(parent.locator(".desk_wbox_head_path")).toHaveValue("file:///tmp/code.py")
    await expect(output.getByRole("log")).toContainText("Hello, world!", { timeout: 120000 })
    await parent.locator("textarea.desk_wbox_body_text_input").fill('import sys\nprint("CPYTHON", sys.version_info.major, sum(i*i for i in range(10)))\n')
    await expect(output.getByRole("log")).toContainText("CPYTHON 3 285", { timeout: 60000 })
    expect(await page.evaluate(async () => { try { await (await navigator.storage.getDirectory()).getFileHandle("code.py"); return true } catch { return false } })).toBe(false)
})

test("C route compiles real C and shows its output", async ({ page }) => {
    test.setTimeout(180000)
    await page.goto("/desk/c")
    const output = page.locator(".desk_wbox").nth(1)
    await expect(output.getByRole("log")).toContainText("Hello, world!", { timeout: 120000 })
    await page.locator(".desk_wbox").first().locator("textarea.desk_wbox_body_text_input").fill('#include <stdio.h>\nint main(void) { int sum=0; for(int i=0;i<10;i++) sum+=i*i; printf("CLANG %d\\n",sum); return 0; }\n')
    await expect(output.getByRole("log")).toContainText("CLANG 285", { timeout: 120000 })
})

test("development starter uses the restored computer's temporary filesystem", async ({ page }) => {
    test.setTimeout(180000)
    await page.goto("/desk")
    await page.locator("#head_menu > summary").click()
    await page.locator('.desk_side_tabs_drop[data-path="desk:computes"] > summary').click()
    page.once("dialog", dialog => dialog.accept("Development computer"))
    await page.locator('[data-options-for="desk:computes"]').getByRole("button", { name: "Compute", exact: true }).click()
    await expect(page.locator(".desk")).not.toHaveAttribute("data-compute", "vfs")
    const selected = await page.locator(".desk").getAttribute("data-compute")
    await page.goto("/desk/python")
    await expect(page.locator(".desk")).toHaveAttribute("data-compute", selected!)
    await expect(page.locator(".desk_wbox").first().locator(".desk_wbox_head_path")).toHaveValue("file:///tmp/code.py")
    await expect(page.locator(".desk_wbox").nth(1).getByRole("log")).toContainText("Hello, world!", { timeout: 120000 })
})
