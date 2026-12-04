import { test, expect } from "./desk_fixture.ts"

test("Memory chrome keeps uploads invisible and controls readable at desktop and phone sizes", async ({ page }) => {
    await page.addInitScript(() => { localStorage.setItem("jazu_theme", "memory"); localStorage.setItem("jazu_mode", "auto") })
    for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme })
        for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
            await page.setViewportSize(viewport)
            await page.goto("/desk")
            const input = page.locator(".desk_wbox_body_empty_input").first()
            await expect(input).toHaveCSS("opacity", "0")
            const head = page.locator(".desk_wbox_head").first()
            const metrics = await head.evaluate(node => {
                const source = node.querySelector(".desk_wbox_head_source")!, label = node.querySelector(".desk_wbox_head_mime > summary")!
                return { source: getComputedStyle(source).backgroundColor, ink: getComputedStyle(label).color, right: node.getBoundingClientRect().right }
            })
            const luminance = (color: string) => color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(value => {
                const v = value / 255
                return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4
            }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0)
            const levels = [luminance(metrics.source), luminance(metrics.ink)].sort((a, b) => a - b)
            expect((levels[1] + .05) / (levels[0] + .05)).toBeGreaterThanOrEqual(4.5)
            expect(metrics.right).toBeLessThanOrEqual(viewport.width)
            const cursor = await input.evaluate(node => getComputedStyle(node).cursor)
            expect(cursor).toContain("image-set(")
            expect(cursor).toContain("2dppx")
            await page.screenshot({ path: `.cache/memory-chrome-${colorScheme}-${viewport.width}.png` })
            // The invisible native input must still accept files through the upload surface.
            await input.setInputFiles({ name: "memory.txt", mimeType: "text/plain", buffer: Buffer.from("Memory upload works") })
            await expect(page.locator(".desk_wbox_body_text_input").first()).toHaveValue("Memory upload works")
        }
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto("/")
    const icon = page.locator("#head_tabs > a > span:not(.head_tab_name)").first()
    await expect(icon).toHaveCSS("font-size", "20px")
})
