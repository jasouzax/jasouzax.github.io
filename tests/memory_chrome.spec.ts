import { test, expect } from "./desk_fixture.ts"
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } })

test("Memory toolbar icons retain glyph fallbacks in Windows High Contrast", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("jazu_theme", "memory"))
    await page.emulateMedia({ forcedColors: "active" })
    await page.goto("/desk")
    const mark = page.locator(".desk_wbox_head_refresh > span").first()
    await expect(mark).toHaveCSS("background-image", "none")
    await expect(mark).toHaveCSS("font-size", "20px")
    await expect(mark).toBeVisible()
})

test("Memory phone chrome reserves both header rows and keeps taskbar captions inside their buttons", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("jazu_theme", "memory"))
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto("/privacy")
    const geometry = await page.evaluate(() => {
        const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
        return { head: box(".desk_wbox_head").bottom, address: box(".desk_wbox_head_address").bottom, document: box(".desk_wbox_body_doc").top, caption: box("#head_tabs .head_tab_name").bottom, button: box("#head_tabs > a").bottom }
    })
    expect(geometry.address).toBeLessThanOrEqual(geometry.head + 1)
    expect(geometry.document).toBeGreaterThanOrEqual(geometry.head - 1)
    expect(geometry.caption).toBeLessThanOrEqual(geometry.button + 1)
    await page.screenshot({ path: ".cache/memory-privacy-phone-polished.png" })
    await page.goto("/#contact")
    await expect(page.locator("#contact .landing_panel")).toHaveCSS("background-color", "rgb(236, 233, 216)")
    await expect(page.locator("#contact .landing_name")).toHaveCSS("color", "rgb(255, 255, 255)")
    await expect(page.locator(".expertise_head")).not.toBeVisible()
    await expect(page.locator(".expertise_search_input")).not.toBeVisible()
    await expect(page.locator(".expertise_dots")).not.toBeVisible()
    await page.screenshot({ path: ".cache/memory-contact-phone-polished.png" })
})

for (const mode of ["light", "dark"] as const) test(`Memory Explorer keeps tree rows, file icons, paths and menus usable in ${mode} mode`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("jazu_theme", "memory"))
    await page.emulateMedia({ colorScheme: mode })
    await page.goto("/desk")
    await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle("xp-fixture", { create: true })
        const child = await dir.getDirectoryHandle("child", { create: true }); await child.getDirectoryHandle("grandchild", { create: true })
        for (let n = 0; n < 30; n++) { const writer = await (await dir.getFileHandle(`file-${n}.txt`, { create: true })).createWritable(); await writer.write("XP text file"); await writer.close() }
        const canvas = document.createElement("canvas"); canvas.width = canvas.height = 32; canvas.getContext("2d")!.fillRect(0, 0, 32, 32)
        const blob = await new Promise<Blob>(done => canvas.toBlob(blob => done(blob!)))
        const writer = await (await dir.getFileHandle("picture.png", { create: true })).createWritable(); await writer.write(blob); await writer.close()
    })
    const path = page.locator(".desk_wbox_head_path").first()
    await path.fill("file:///home/user/xp-fixture"); await path.press("Enter")
    const grid = page.locator(".desk_folder_grid")
    await expect(grid.locator(".desk_folder_tile")).toHaveCount(32)
    await path.blur()
    await expect(path).toHaveCSS("opacity", "0")
    await expect(page.locator(".desk_wbox_head_breadcrumbs").first()).toBeVisible()
    await path.focus(); await expect(path).toHaveCSS("opacity", "1")
    await expect(page.locator(".desk_wbox_head_breadcrumbs").first()).toHaveCSS("visibility", "hidden")
    await path.blur()
    const text = grid.locator('.desk_folder_tile[data-path="/home/user/xp-fixture/file-0.txt"]')
    await expect.poll(() => text.locator(".desk_folder_preview").evaluate(node => getComputedStyle(node, "::before").content)).not.toBe("none")
    await expect(text.locator(".desk_folder_text")).not.toBeVisible()
    await expect(text).toHaveCSS("background-color", "rgba(0, 0, 0, 0)")
    await expect(text.locator(".desk_folder_name")).toHaveCSS("color", mode === "light" ? "rgb(0, 0, 0)" : "rgb(236, 236, 236)")
    await expect(text.locator(".desk_folder_name")).toHaveCSS("text-align", "center")
    await expect(text.locator(".desk_folder_name")).toHaveCSS("display", "block")
    const picture = grid.locator('.desk_folder_tile[data-path="/home/user/xp-fixture/picture.png"]')
    await picture.scrollIntoViewIfNeeded(); await expect(picture.locator(".desk_folder_preview > img")).toBeVisible()
    if (await page.locator("#head_menu").getAttribute("open") === null) await page.locator("#head_menu > summary").click()
    await page.screenshot({ path: `.cache/memory-explorer-${mode}.png` })
    const tree = page.locator('.desk_side_page[data-path="file:///"]')
    for (const name of ["/", "/home", "/home/user", "/home/user/xp-fixture"]) {
        const box = tree.locator(`.desk_side_item[data-path="${name}"] > details`)
        await expect(box).toBeVisible()
        if (await box.getAttribute("open") === null) await box.locator(":scope > summary").click({ position: { x: 7, y: 12 } })
    }
    const parent = tree.locator('.desk_side_item[data-path="/home/user/xp-fixture"] > details'), child = tree.locator('.desk_side_item[data-path="/home/user/xp-fixture/child"] > details > summary')
    await expect(child).toBeVisible()
    const a = (await parent.locator(":scope > summary").boundingBox())!, b = (await child.boundingBox())!
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height)
    await parent.locator(":scope > summary").click({ position: { x: 7, y: 12 } })
    await expect(parent).not.toHaveAttribute("open", "")
    await expect(child).not.toBeVisible()
    await parent.locator(":scope > summary").click({ position: { x: 7, y: 12 } })
    await expect(child).toBeVisible()
    const first = page.locator("#head_path > a").first()
    await expect(first).toHaveCSS("position", "static")
    await expect(page.locator("#head_account > summary > span").first()).toHaveCSS("font-size", "24px")
    await expect(page.locator(".desk_side_mode")).toHaveCSS("border-radius", "3px")
    for (const [action, image] of [["previous", "Back_small"], ["forward", "Forward_small"], ["refresh", "Refresh_small"], ["fullscreen", "Full_Screen_small"], ["download", "shdocvw.dll_14_113.ico"]]) {
        const mark = page.locator(`.desk_wbox_head_${action} > span`).first()
        const asset = await mark.evaluate(node => getComputedStyle(node).backgroundImage)
        expect(asset).toContain(image)
        const url = /url\("?([^"\)]+)/.exec(asset)![1]
        const resource = await page.request.get(url)
        expect(resource.ok()).toBe(true)
        expect(resource.headers()["content-type"]).toContain("image/png")
    }
    await page.screenshot({ path: `.cache/memory-explorer-${mode}.png` })
    const iconBounds = await page.locator(".desk_side_icon").evaluate(node => {
        const range = document.createRange(); range.selectNodeContents(node)
        const glyph = range.getBoundingClientRect(), frame = node.getBoundingClientRect()
        return { x: Math.abs((glyph.left + glyph.right - frame.left - frame.right) / 2), contained: glyph.left >= frame.left && glyph.right <= frame.right && glyph.top >= frame.top && glyph.bottom <= frame.bottom }
    })
    expect(iconBounds.x).toBeLessThan(1); expect(iconBounds.contained).toBe(true)
    const startGap = await page.evaluate(() => {
        const start = document.querySelector("#head_menu > summary")!.getBoundingClientRect(), tab = document.querySelector("#head_tabs > a")!.getBoundingClientRect()
        return tab.left - start.right
    })
    expect(startGap).toBeGreaterThanOrEqual(6)
    await expect(page.locator("#head_menu > summary")).toHaveCSS("border-top-right-radius", "999px")
    const connector = await child.evaluate(node => {
        const row = node.getBoundingClientRect(), box = node.parentElement!.getBoundingClientRect()
        const expansion = getComputedStyle(node, "::after"), guide = getComputedStyle(node.parentElement!, "::before"), arm = getComputedStyle(node, "::before")
        return { expander: row.left + parseFloat(expansion.left) + parseFloat(expansion.width) / 2, guide: box.left + parseFloat(guide.left) + .5, armY: parseFloat(arm.top), expanderY: parseFloat(expansion.top) + parseFloat(expansion.height) / 2, display: arm.display }
    })
    expect(connector.guide).toBeCloseTo(connector.expander, 1)
    expect(connector.armY).toBeCloseTo(connector.expanderY, 1)
    expect(connector.display).toBe("block")
    const grip = page.locator(".desk_wbox_head_drop > summary").first()
    await expect(grip).toHaveCSS("font-size", "0px")
    expect(await grip.evaluate(node => getComputedStyle(node).backgroundImage)).toContain("repeating-linear-gradient")
    await grip.click(); await expect(page.locator(".desk_wbox_head_drop").first()).toHaveAttribute("open", "")
    await grip.click()
    await page.locator("#head_account > summary").click()
    const account = page.locator("#head_account .list_drop_li > button:visible").first()
    await expect(account).toHaveCSS("background-color", "rgba(0, 0, 0, 0)")
    await account.hover(); await expect(account).toHaveCSS("background-color", "rgb(49, 106, 197)")
    await expect(account).toHaveCSS("color", "rgb(255, 255, 255)")
    await page.screenshot({ path: `.cache/memory-controls-fixed-${mode}.png` })
    await page.locator("#head_account > summary").click()
    await page.evaluate(() => { document.body.style.minHeight = "1800px" })
    await page.screenshot({ path: `.cache/memory-scrollbar-${mode}.png` })
})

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
