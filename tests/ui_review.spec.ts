/** Regression cases found during the complete page/dialog layout sweep. */
import { test, expect } from "./desk_fixture.ts"
test("MIME labels keep readable contrast inside inverse window headers", async ({ page }) => {
    for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme }); await page.goto("/desk")
        const ratio = await page.locator(".desk_wbox_head_mime > summary").first().evaluate(summary => {
            const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1; const context = canvas.getContext("2d")!, chain: Element[] = []
            for (let node: Element | null = summary; node; node = node.parentElement) { chain.push(node); if (node.classList.contains("desk_wbox_head")) break }
            for (const node of chain.reverse()) { context.fillStyle = getComputedStyle(node).backgroundColor; context.fillRect(0, 0, 1, 1) }
            const background = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3); context.clearRect(0, 0, 1, 1); context.fillStyle = getComputedStyle(summary).color; context.fillRect(0, 0, 1, 1)
            const ink = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3), luminance = (values: number[]) => values.map(value => { const v = value / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0)
            const levels = [luminance(background), luminance(ink)].sort((a, b) => a - b); return (levels[1] + .05) / (levels[0] + .05)
        })
        expect(ratio).toBeGreaterThanOrEqual(4.5)
    }
})
for (const theme of ["default", "memory"]) {
    test(`${theme} dialogs keep fields and actions readable on compact screens`, async ({ page }) => {
        await page.addInitScript(theme => { localStorage.setItem("jazu_theme", theme); localStorage.setItem("jazu_mode", "auto") }, theme)
        await page.setViewportSize({ width: 320, height: 640 }); await page.emulateMedia({ colorScheme: "dark" })
        await page.route("**/api/_/session*", route => route.fulfill({ json: { user: null, csrf: "", google_enabled: false, host_login: true } }))
        await page.route("**/api/_/auth/host", route => route.fulfill({ status: 401, json: { error: { message: "Review credentials rejected" } } }))
        await page.route("**/review-source.txt", route => route.fulfill({ contentType: "text/plain", body: "Review source" }))
        await page.goto("/desk")
        await page.locator("#head_account > summary").focus(); await page.locator("#head_account > summary").press("Enter"); await page.locator('[data-sign="host"]').click()
        const login = page.getByRole("dialog", { name: "Login with username" }); await expect(login).toBeVisible()
        for (const name of ["Username", "Password"]) expect((await login.getByLabel(name, { exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(40)
        const close = login.getByRole("button", { name: "Close", exact: true }); expect((await close.boundingBox())!.width).toBeGreaterThanOrEqual(32)
        await login.getByLabel("Username", { exact: true }).fill("review"); await login.getByLabel("Password", { exact: true }).fill("synthetic")
        await login.getByRole("button", { name: "Login", exact: true }).click(); await expect(login.getByRole("alert")).toContainText("Review credentials rejected"); await expect(login.getByLabel("Password", { exact: true })).toHaveValue("")
        const rect = (await login.boundingBox())!; expect(rect.x).toBeGreaterThanOrEqual(15); expect(rect.x + rect.width).toBeLessThanOrEqual(305); expect(rect.height).toBeLessThan(609)
        await close.click(); await expect(login).toHaveCount(0)
        const path = page.locator(".desk_wbox_head_path").first(); await path.fill("/review-source.txt"); await path.press("Enter"); await expect(page.locator(".desk_wbox_body_text_input")).toHaveValue("Review source")
        await page.locator(".desk_wbox_body_text_input").fill("Dirty review source"); const save = page.locator(".desk_wbox_head_save").first(); await save.click()
        const dialog = page.getByRole("dialog", { name: "Save to folder" }), name = dialog.getByRole("textbox", { name: "Name", exact: true })
        await expect(name).toBeFocused(); expect((await name.boundingBox())!.height).toBeGreaterThanOrEqual(40)
        await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeEnabled()
        const colors = await dialog.getByRole("button", { name: "Save", exact: true }).evaluate(button => ({ ink: getComputedStyle(button).color, background: getComputedStyle(button).backgroundColor }))
        const luminance = (color: string) => color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(n => { const value = n / 255; return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4 }).reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0)
        const levels = [luminance(colors.ink), luminance(colors.background)].sort((a, b) => a - b); expect((levels[1] + .05) / (levels[0] + .05)).toBeGreaterThanOrEqual(4.5)
        const cancel_box = (await dialog.getByRole("button", { name: "Cancel", exact: true }).boundingBox())!, save_box = (await dialog.getByRole("button", { name: "Save", exact: true }).boundingBox())!
        expect(cancel_box.y).toBe(save_box.y); expect(cancel_box.height).toBeGreaterThanOrEqual(40)
        await name.fill("../invalid"); await dialog.getByRole("button", { name: "Save", exact: true }).click(); await expect(name).toHaveAttribute("aria-invalid", "true"); await expect(dialog.getByRole("status")).not.toHaveText("")
        await page.keyboard.press("Escape"); await expect(dialog).toHaveCount(0); await expect(save).toHaveClass(/is_dirty/)
    })
    test(`${theme} keyboard focus preserves control dimensions and code caret visibility`, async ({ page }) => {
        await page.addInitScript(theme => { localStorage.setItem("jazu_theme", theme); localStorage.setItem("jazu_mode", "auto") }, theme)
        await page.goto("/")
        const controls = page.locator("#head_account > summary, #head_language > summary, .landing_btn"); expect(await controls.count()).toBeGreaterThan(2)
        for (const control of await controls.all()) {
            const before = await control.evaluate(node => { const rect = node.getBoundingClientRect(); return { width: rect.width, height: rect.height, border: getComputedStyle(node).borderWidth } })
            await page.keyboard.press("Tab"); await control.focus()
            const after = await control.evaluate(node => { const rect = node.getBoundingClientRect(), css = getComputedStyle(node); return { width: rect.width, height: rect.height, border: css.borderWidth, outline: css.outlineStyle } })
            expect(after.width).toBe(before.width); expect(after.height).toBe(before.height); expect(after.border).toBe(before.border); expect(after.outline).toBe("solid")
        }
        await page.goto("/privacy"); const root = page.locator(".desk_wbox_head_breadcrumbs").getByRole("button", { name: "/", exact: true }).first(); expect((await root.boundingBox())!.width).toBeGreaterThanOrEqual(24)
        await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/desk/c")
        const area = page.locator(".desk_wbox_body_text_input").first(); await expect(area).toBeVisible(); await area.focus(); await area.press("Control+Home"); await area.press("ArrowDown"); await area.press("End")
        await expect.poll(() => area.evaluate(node => node.closest(".desk_wbox_body_text")!.scrollLeft)).toBeGreaterThan(0)
        const caret = await area.evaluate((input: HTMLTextAreaElement) => { const layer = input.parentElement!.querySelector(".desk_wbox_body_text_colour")!, walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT); let remaining = input.selectionEnd, node = walker.nextNode(); while (node && remaining > (node.textContent?.length || 0)) { remaining -= node.textContent?.length || 0; node = walker.nextNode() }; const range = document.createRange(); range.setStart(node!, remaining); range.collapse(true); const rect = range.getBoundingClientRect(); return { x: rect.x, right: rect.right, viewport: innerWidth } })
        expect(caret.x).toBeGreaterThanOrEqual(0); expect(caret.right).toBeLessThanOrEqual(caret.viewport + 1)
    })
}
