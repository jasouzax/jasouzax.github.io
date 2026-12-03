import { test, expect, type Page } from "./desk_fixture.ts"
test.use({ hasTouch: true, serviceWorkers: "block" })

async function touch_drag(page: Page, from: { x: number, y: number }, to: { x: number, y: number }) {
    const session = await page.context().newCDPSession(page)
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] })
    for (let step = 1; step <= 8; step++) await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + (to.x - from.x) * step / 8, y: from.y + (to.y - from.y) * step / 8 }] })
    return { end: async (cancel = false) => { await session.send("Input.dispatchTouchEvent", { type: cancel ? "touchCancel" : "touchEnd", touchPoints: [] }); await session.detach() } }
}

async function tab_drag(page: Page, target: string, after = true) {
    const handle = page.locator("#desk_win_3 .desk_wbox_head_drop > summary"), tab = page.locator(`#head_tabs > a[data-desk-tab="${target}"]`)
    await expect(handle).toHaveCSS("touch-action", "none")
    const from = (await handle.boundingBox())!, to = (await tab.boundingBox())!
    return touch_drag(page, { x: from.x + from.width / 2, y: from.y + from.height / 2 }, { x: to.x + to.width * (after ? .75 : .25), y: to.y + to.height / 2 })
}

test("portrait direction controls reorder header tabs while keeping the moved window focused", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto("/desk")
    await page.keyboard.press("Control+Enter"); await page.keyboard.press("Control+Enter")
    const moved = page.locator("#desk_win_3"), tabs = page.locator("#head_tabs > a[data-desk-tab]")
    const order = () => tabs.evaluateAll(elements => elements.map(element => element.getAttribute("data-desk-tab")))
    await expect.poll(order).toEqual(["1", "2", "3"])
    for (const [direction, expected] of [["left", ["1", "3", "2"]], ["right", ["1", "2", "3"]]] as const) {
        await moved.locator(".desk_wbox_head_drop > summary").click()
        await moved.locator(`[data-move="${direction}"]`).click()
        await expect.poll(order).toEqual(expected)
        await expect(moved).toBeVisible()
        await expect(page.locator('#head_tabs > a[data-desk-tab="3"]')).toHaveAttribute("aria-current", "location")
        await expect(page.locator(".desk > .desk_wbox:visible")).toHaveCount(1)
    }
    await moved.locator(".desk_wbox_head_drop > summary").click()
    await expect(moved.locator('[data-move="top"]')).toBeHidden()
    await expect(moved.locator('[data-move="bottom"]')).toBeHidden()
})

test("portrait touch drags reorder tabs, preserve minimized peers and cancel on interruption", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/desk")
    await page.keyboard.press("Control+Enter"); await page.keyboard.press("Control+Enter")
    const tabs = page.locator("#head_tabs > a[data-desk-tab]"), order = () => tabs.evaluateAll(elements => elements.map(element => element.getAttribute("data-desk-tab")))
    const preview = page.locator("body > .desk_dock_preview")
    const cancelled = await tab_drag(page, "1")
    await expect(preview).toBeVisible(); await expect(preview).toHaveAttribute("data-drop", "right"); await expect(preview).toHaveCSS("pointer-events", "none")
    await cancelled.end(true)
    await expect(preview).toHaveCount(0); await expect.poll(order).toEqual(["1", "2", "3"])
    const rotated = await tab_drag(page, "1")
    await expect(preview).toBeVisible()
    await page.setViewportSize({ width: 1000, height: 700 })
    await expect(preview).toHaveCount(0); await rotated.end()
    await expect.poll(order).toEqual(["1", "2", "3"])
    await page.setViewportSize({ width: 390, height: 844 })
    const committed = await tab_drag(page, "1"); await committed.end()
    await expect.poll(order).toEqual(["1", "3", "2"])
    await expect(page.locator('#head_tabs > a[data-desk-tab="3"]')).toHaveAttribute("aria-current", "location")
    await expect(page.locator("#desk_win_3 .desk_wbox_head_drop")).not.toHaveAttribute("open", "")
    const peer = page.locator('#head_tabs > a[data-desk-tab="2"]')
    await peer.click(); await expect(peer).toHaveAttribute("aria-current", "location")
    await peer.click(); await expect(peer).toHaveAttribute("data-minimized", "")
    await page.locator('#head_tabs > a[data-desk-tab="3"]').click()
    await page.locator("#desk_win_3 .desk_wbox_head_drop > summary").click(); await page.locator('#desk_win_3 [data-move="right"]').click()
    await expect.poll(order).toEqual(["1", "2", "3"])
    await expect(page.locator('#head_tabs > a[data-desk-tab="2"]')).toHaveAttribute("data-minimized", "")
    const around_minimized = await tab_drag(page, "2", false); await around_minimized.end()
    await expect.poll(order).toEqual(["1", "3", "2"])
    await expect(page.locator('#head_tabs > a[data-desk-tab="2"]')).toHaveAttribute("data-minimized", "")
    await expect(page.locator(".desk > .desk_wbox:visible")).toHaveCount(1)
    await page.screenshot({ path: ".cache/portrait-window-movement.png" })
})

test("landscape touch dragging swaps windows and fixed desks keep movement locked", async ({ page }) => {
    await page.goto("/desk"); await page.keyboard.press("Control+Enter")
    const handle = (await page.locator("#desk_win_2 .desk_wbox_head_drop > summary").boundingBox())!, target = (await page.locator("#desk_win_1").boundingBox())!
    const drag = await touch_drag(page, { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }, { x: target.x + target.width / 2, y: target.y + target.height / 2 })
    await expect(page.locator(".desk_dock_preview")).toHaveAttribute("data-drop", "swap"); await drag.end()
    await expect.poll(() => page.locator("#head_tabs > a[data-desk-tab]").evaluateAll(elements => elements.map(element => element.getAttribute("data-desk-tab")))).toEqual(["2", "1"])
    await page.route(/\/desk\/?$/, async route => { const response = await route.fetch(); await route.fulfill({ response, body: (await response.text()).replace('id="desk"', 'id="desk" data-fixed=""') }) })
    await page.goto("/desk"); await expect(page.locator("#desk")).toHaveAttribute("data-fixed", ""); await page.keyboard.press("Control+Enter")
    await expect(page.locator(".desk > .desk_wbox")).toHaveCount(1)
    const locked = page.locator(".desk_wbox_head_drop > summary")
    if (await locked.isVisible()) {
        const box = (await locked.boundingBox())!, attempt = await touch_drag(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, { x: box.x - 50, y: box.y + 80 })
        await expect(page.locator(".desk_dock_preview")).toHaveCount(0); await attempt.end()
    }
    await expect(page.locator("html")).not.toHaveClass(/desk_dragging/)
})
