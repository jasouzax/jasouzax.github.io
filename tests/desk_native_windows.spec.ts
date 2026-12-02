import { test, expect, type Page } from "./desk_fixture.ts"
async function native_bridge(page: Page): Promise<void> {
    await page.addInitScript(() => {
        const native = [{ id: "21", title: "Native editor", app: "Editor", x: 0, y: 0, width: 400, height: 300 }]
        ;(window as any).nativeCalls = []
        window.addEventListener("message", event => {
            if (event.source !== window || event.data?.channel !== "jazu-host" || event.data.direction !== "to_host" || event.data.message?.type !== "desktop") return
            const { id, request } = event.data.message
            ;(window as any).nativeCalls.push(request)
            let result: unknown = {}
            if (request.op === "info") result = { platform: "linux", home: "/", root: "/", user: "tester", wm: "i3", audio: false, input: false }
            if (request.op === "windows") result = native.slice()
            if (request.op === "window_close") native.splice(native.findIndex(item => item.id === request.id), 1)
            if (request.op === "fs") result = request.request.op === "list" ? { op: "list", entries: [] } : { op: "stat", stat: { kind: "directory", size: 0, mtime: 0 } }
            window.postMessage({ channel: "jazu-host", direction: "to_page", message: { type: "desktop_result", id, result } }, location.origin)
        })
    })
}
test("native applications join desk layouts, resize, hide, return and close through the native bridge", async ({ page }) => {
    await native_bridge(page)
    await page.goto("/desk")
    await page.evaluate(() => window.postMessage({ channel: "jazu-host", direction: "to_page", message: { type: "hello", extension: "electron" } }, location.origin))
    const slot = page.locator('[data-native-slot="21"]')
    await expect(slot).toBeVisible()
    await expect.poll(() => page.evaluate(() => (window as any).nativeCalls.filter((r: any) => r.op === "project").length)).toBeGreaterThan(0)
    const original = await slot.boundingBox()
    await page.setViewportSize({ width: 1600, height: 900 })
    await expect.poll(() => page.evaluate(() => (window as any).nativeCalls.filter((r: any) => r.op === "project").length)).toBeGreaterThan(1)
    expect(await slot.boundingBox()).not.toEqual(original)
    // The ordinary Windows menu hides and restores the same native slot.
    await page.locator("#head_menu > summary").click()
    await page.locator('.desk_side_tabs_drop[data-path="desk:windows"] > summary').click()
    const entry = page.locator('.desk_window_entry[data-window-id="2"]')
    const parent = page.locator('.desk_window_entry[data-window-id="1"]')
    await entry.locator(":scope > details > summary").dragTo(parent.locator(":scope > details > summary"))
    await expect(parent.locator('[data-window-id="2"]')).toHaveCount(1)
    await parent.locator(":scope > details > summary").dragTo(entry.locator(":scope > details > summary"))
    await expect(entry.locator('[data-window-id="1"]')).toHaveCount(0)
    await entry.locator(":scope > details > summary").click()
    const options = page.locator('[data-options-for="desk:windows"]')
    await options.getByRole("button", { name: "Hide window", exact: true }).click()
    await expect.poll(() => page.evaluate(() => (window as any).nativeCalls.some((r: any) => r.op === "window_visible" && !r.visible))).toBe(true)
    await options.getByRole("button", { name: "Show window", exact: true }).click()
    await expect(slot).toBeVisible()
    await expect.poll(() => page.evaluate(() => (window as any).nativeCalls.some((r: any) => r.op === "window_visible" && r.visible))).toBe(true)
    const focused = await page.evaluate(() => (window as any).nativeCalls.filter((r: any) => r.op === "focus").length)
    await options.getByRole("button", { name: "Show window", exact: true }).click()
    await expect.poll(() => page.evaluate(() => (window as any).nativeCalls.filter((r: any) => r.op === "focus").length)).toBeGreaterThan(focused)
    await options.getByRole("button", { name: "Delete", exact: true }).click()
    await expect(slot).toHaveCount(0)
    expect(await page.evaluate(() => (window as any).nativeCalls.filter((r: any) => r.op === "window_close").length)).toBe(1)
})

test("a fixed desk preserves its authored windows when the native bridge becomes available", async ({ page }) => {
    await native_bridge(page)
    await page.route(/\/desk\/?$/, async route => {
        const response = await route.fetch()
        await route.fulfill({ response, body: (await response.text()).replace('id="desk"', 'id="desk" data-fixed=""') })
    })
    await page.goto("/desk")
    await page.evaluate(() => window.postMessage({ channel: "jazu-host", direction: "to_page", message: { type: "hello", extension: "electron" } }, location.origin))
    await expect(page.locator("[data-native-desktop]")).toHaveCount(1)
    await expect(page.locator(".desk_wbox")).toHaveCount(1)
    await expect(page.locator("[data-native-slot]")).toHaveCount(0)
    expect(await page.evaluate(() => (window as any).nativeCalls.some((r: any) => ["project", "window_visible", "window_close"].includes(r.op)))).toBe(false)
})

test("portrait navigation overlays temporarily hide native surfaces", async ({ page }) => {
    await native_bridge(page)
    await page.setViewportSize({ width: 600, height: 900 })
    await page.goto("/desk")
    await page.evaluate(() => window.postMessage({ channel: "jazu-host", direction: "to_page", message: { type: "hello", extension: "electron" } }, location.origin))
    await expect(page.locator('[data-native-slot="21"]')).toBeVisible()
    await page.locator("#head_menu > summary").click()
    await expect.poll(() => page.evaluate(() => (window as any).nativeCalls.some((r: any) => r.op === "window_visible" && !r.visible))).toBe(true)
    await page.locator("#head_menu > summary").click()
    await expect.poll(() => page.evaluate(() => (window as any).nativeCalls.some((r: any) => r.op === "window_visible" && r.visible))).toBe(true)
})
