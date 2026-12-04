import { test, expect } from "./desk_fixture.ts"
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } })

for (const mode of ["light", "dark"] as const) test(`Fresh keeps Aero chrome, readable documents and smooth artwork in ${mode} mode`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("jazu_theme", "fresh"))
    await page.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" })
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport); await page.goto("/privacy")
        await expect(page.locator("html")).toHaveAttribute("data-theme", "fresh")
        expect(await page.locator("body").evaluate(node => getComputedStyle(node).fontFamily)).toContain("Segoe UI")
        const geometry = await page.evaluate(() => {
            const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
            return { width: innerWidth, height: innerHeight, content: document.documentElement.scrollWidth, head: rect(".desk_wbox_head").bottom, doc: rect(".desk_wbox_body_doc").top, taskbar: rect("#head_tabs").top, taskbarEnd: rect("#head_tabs").bottom, caption: rect("#head_tabs .head_tab_name").bottom }
        })
        expect(geometry.content).toBeLessThanOrEqual(geometry.width)
        expect(geometry.doc).toBeGreaterThanOrEqual(geometry.head - 1)
        expect(geometry.taskbar).toBeGreaterThanOrEqual(geometry.height - 50)
        expect(geometry.caption).toBeLessThanOrEqual(geometry.taskbarEnd + 1)
        const colors = await page.locator(".desk_wbox_body_doc").evaluate(node => ({ ink: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor }))
        const luminance = (color: string) => color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(n => { const v = n / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0)
        const levels = [luminance(colors.ink), luminance(colors.background)].sort((a, b) => a - b)
        expect((levels[1] + .05) / (levels[0] + .05)).toBeGreaterThanOrEqual(4.5)
        await page.screenshot({ path: `.cache/fresh-privacy-${mode}-${viewport.width}.png` })
    }
    await page.setViewportSize({ width: 1440, height: 1000 }); await page.goto("/")
    const css = await (await page.request.get(await page.locator('link[data-theme-css="fresh"]').getAttribute("href") as string)).text()
    expect(css).not.toContain("winxp")
    expect(css).not.toContain("pixelated")
    expect(css).toContain("fresh-bg")
    const image = await page.locator("body").evaluate(node => getComputedStyle(node, "::before").backgroundImage)
    const resource = await page.request.get(/url\("?([^"\)]+)/.exec(image)![1])
    expect(resource.ok()).toBe(true); expect(resource.headers()["content-type"]).toContain("image/svg+xml")
    await page.screenshot({ path: `.cache/fresh-home-${mode}.png` })
})

test("Fresh switches through the real theme menu and still accepts local files", async ({ page }) => {
    await page.goto("/desk")
    const choose = async (theme: string) => {
        if (await page.locator("#head_theme").getAttribute("open") === null) await page.locator("#head_theme > summary").click()
        await page.locator(`label[for="theme_name_${theme}"]`).click()
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme)
        await expect(page.locator("#main-content")).not.toHaveAttribute("inert", "")
    }
    await choose("fresh"); await choose("memory"); await choose("fresh")
    await page.locator("#head_theme > summary").click()
    const input = page.locator(".desk_wbox_body_empty_input").first()
    await expect(input).toHaveCSS("opacity", "0")
    await input.setInputFiles({ name: "fresh.txt", mimeType: "text/plain", buffer: Buffer.from("Fresh local editing") })
    await expect(page.locator(".desk_wbox_body_text_input")).toHaveValue("Fresh local editing")
})

test("Fresh supports Windows High Contrast without a bitmap backdrop", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("jazu_theme", "fresh"))
    await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" })
    await page.goto("/desk")
    const button = page.locator(".desk_wbox_head_refresh").first()
    await expect(button).toBeVisible(); await button.focus()
    await expect(button).toHaveCSS("outline-style", "solid")
    expect(await page.locator("body").evaluate(node => getComputedStyle(node, "::before").backgroundImage)).toBe("none")
})
