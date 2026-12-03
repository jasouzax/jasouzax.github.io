import { test, expect, type Page } from "./desk_fixture.ts"
async function side(page: Page, name: string) {
    if (await page.locator("#head_menu").getAttribute("open") === null) await page.locator("#head_menu > summary").click()
    const tab = page.locator(`.desk_side_tabs_drop[data-path="desk:${name}"]`)
    if (await tab.getAttribute("open") === null) await tab.locator("summary").click()
}
async function open_desk(page: Page) {
    await page.goto("/desk")
    await page.evaluate(() => {
        const layer = document.querySelector<HTMLElement>("#theme_background .background"), module = (window as any).jazu_theme_modules?.default
        if (layer && module) module.mount(layer, { name: "default", mode: "auto" }).pause()
    })
}
test("dividers keep fast pointer drags and corner handles resize both axes", async ({ page }) => {
    await open_desk(page)
    for (let n = 0; n < 3; n++) await page.keyboard.press("Control+Enter")
    await side(page, "windows")
    const menu = page.locator(".desk_side"), edge = page.locator('.desk_gap[data-axis="menu"]:not(.desk_gap_corner)')
    const box = (await edge.boundingBox())!, width = (await menu.boundingBox())!.width
    await page.mouse.move(box.x + 3, box.y + 150); await page.mouse.down()
    for (const [x, y] of [[1300, 900], [5, 5], [1100, 80], [box.x + 73, box.y + 150]]) await page.mouse.move(x, y)
    await expect.poll(async () => (await menu.boundingBox())!.width).toBeGreaterThan(width + 50)
    await page.mouse.up()
    const corner = (await page.locator('.desk_gap_corner[data-axis="col"]').first().boundingBox())!, first = page.locator(".desk_wbox").first(), before = (await first.boundingBox())!
    await page.mouse.move(corner.x + 3, corner.y + 3); await page.mouse.down(); await page.mouse.move(1400, 50); await page.mouse.move(corner.x + 63, corner.y + 43); await page.mouse.up()
    const after = (await first.boundingBox())!
    expect(after.width).toBeGreaterThan(before.width + 40); expect(after.height).toBeGreaterThan(before.height + 20)
    const joint = (await page.locator('.desk_gap_corner[data-axis="menu"]').first().boundingBox())!, menu_before = (await menu.boundingBox())!.width
    await page.mouse.move(joint.x + 3, joint.y + 3); await page.mouse.down(); await page.mouse.move(joint.x + 33, joint.y - 22); await page.mouse.up()
    expect((await menu.boundingBox())!.width).toBeGreaterThan(menu_before + 20)
    expect((await first.boundingBox())!.height).toBeLessThan(after.height - 15)
    await expect(page.locator("html")).not.toHaveClass(/desk_resizing/)
})
test("filesystem items connect inline and mount in a virtual computer", async ({ page }) => {
    await page.addInitScript(() => { (window as any).showDirectoryPicker = async () => {
        const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle("shared-fixture", { create: true }), writer = await (await dir.getFileHandle("shared.txt", { create: true })).createWritable()
        await writer.write("Shared mount data"); await writer.close(); return dir
    } })
    page.on("dialog", () => { throw new Error("Creation must not open a prompt") })
    await open_desk(page); await side(page, "computes")
    const tools = page.locator('[data-options-for="desk:computes"]'), rename = page.locator(".desk_computes_menu .desk_item_rename")
    await tools.getByRole("button", { name: "Compute", exact: true }).click()
    await expect(rename).toHaveValue("Computer 2"); await rename.fill("Test computer"); await rename.press("Enter")
    await tools.getByRole("button", { name: "Filesystem", exact: true }).click()
    await expect(rename).toHaveValue("Filesystem 1"); await rename.fill("Shared files"); await rename.press("Enter")
    const fs = page.locator('.desk_computes_menu [data-compute-id]').filter({ has: page.locator(':scope > details > summary', { hasText: "Shared files" }) })
    await fs.getByRole("button", { name: "Connect to folder", exact: true }).click()
    await expect(fs.getByText("Connected · shared-fixture")).toBeVisible()
    const computer = page.locator('.desk_computes_menu [data-compute-id]').filter({ has: page.locator(':scope > details > summary', { hasText: "Test computer" }) })
    await fs.locator(":scope > details > summary").dragTo(computer.locator(":scope > details > summary"))
    await expect(computer.locator('[data-compute-id]')).toHaveCount(1)
    await computer.locator(":scope > details > summary").click()
    const path = page.locator(".desk_wbox_head_path").first(); await path.fill("file:///mnt/shared.txt"); await path.press("Enter")
    await expect(page.locator(".desk_wbox_body_text_input").first()).toHaveValue("Shared mount data")
    await tools.getByRole("button", { name: "Compute", exact: true }).click()
    await expect(rename).toBeVisible(); await rename.fill("Other computer"); await rename.press("Enter")
    const other = page.locator('.desk_computes_menu [data-compute-id]').filter({ has: page.locator(':scope > details > summary', { hasText: "Other computer" }) })
    await computer.locator(":scope > details > summary").dragTo(fs.locator(":scope > details > summary"))
    await other.locator(":scope > details > summary").dragTo(fs.locator(":scope > details > summary"))
    await expect(fs.locator(":scope > details > .desk_side_item_sub > li > [data-compute-id]")).toHaveCount(2)
    await other.locator(":scope > details > summary").click()
    await path.fill("file:///mnt/"); await path.press("Enter")
    await page.locator('.desk_folder_tile[data-path="/mnt/shared.txt"]').click()
    await expect(page.locator(".desk_wbox_body_text_input").first()).toHaveValue("Shared mount data")
    await page.screenshot({ path: ".cache/ui-improvement-computes.png" })
})
test("desktop items persist dropped windows and subsequent edits", async ({ page }) => {
    page.on("dialog", dialog => dialog.accept())
    await open_desk(page)
    await page.locator('.desk_wbox input[type="file"]').first().setInputFiles({ name: "keep.txt", mimeType: "text/plain", buffer: Buffer.from("keep me") })
    await page.keyboard.press("Control+Enter"); await side(page, "windows")
    await page.locator('[data-options-for="desk:windows"]').getByRole("button", { name: "Desktop", exact: true }).click()
    const rename = page.getByRole("textbox", { name: "Rename desktop", exact: true })
    await expect(rename).toHaveValue("Desktop 1"); await rename.fill("Kept files"); await rename.press("Enter")
    const group = page.locator(".desktop_group").filter({ hasText: "Kept files" })
    await page.locator('.desk_windows_menu [data-window-id="1"] > details > summary').dragTo(group.locator(":scope > details > summary"))
    await expect(group.locator('[data-window-id="1"]')).toHaveCount(1)
    await page.locator("#head_menu > summary").click(); await page.locator("#desk_win_1 .desk_wbox_body_text_input").fill("saved after dragging")
    await expect.poll(() => page.evaluate(() => new Promise<string | null>(resolve => {
        const opening = indexedDB.open("jazu_desktops", 1)
        opening.onsuccess = () => { const db = opening.result, get = db.transaction("groups").objectStore("groups").getAll(); get.onsuccess = async () => { resolve(get.result[0]?.windows[0]?.draft ? await get.result[0].windows[0].draft.text() : null); db.close() } }
    }))).toBe("saved after dragging")
    await page.reload(); await expect(page.locator(".desk_wbox")).toHaveCount(1); await expect(page.locator(".desk_wbox_body_text_input")).toHaveValue("saved after dragging")
})
test("opening files replaces the focused window until New Window reserves a tile", async ({ page }) => {
    await open_desk(page)
    await page.evaluate(async () => { const root = await navigator.storage.getDirectory(); for (const name of ["one.txt", "two.txt"]) { const writer = await (await root.getFileHandle(name, { create: true })).createWritable(); await writer.write(name); await writer.close() } })
    const path = page.locator(".desk_wbox_head_path").first(); await path.fill("file:///home/user"); await path.press("Enter")
    await page.locator('.desk_folder_tile[data-path="/home/user/one.txt"]').click()
    await expect(page.locator(".desk_wbox")).toHaveCount(1); await expect(page.locator(".desk_wbox_body_text_input")).toHaveValue("one.txt")
    await page.keyboard.press("Control+Enter")
    const next = page.locator(".desk_wbox_head_path").nth(1); await next.fill("file:///home/user/two.txt"); await next.press("Enter")
    await expect(page.locator(".desk_wbox")).toHaveCount(2); await expect(page.locator(".desk_wbox_body_text_input").nth(1)).toHaveValue("two.txt")
})
