import { test, expect } from "./desk_fixture.ts"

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
