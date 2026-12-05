import { test, expect, type Page } from "./desk_fixture.ts"
import { readFile } from "node:fs/promises"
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
    await expect(rename).toHaveValue("Computer 1"); await rename.fill("Test computer"); await rename.press("Enter")
    await tools.getByRole("button", { name: "Filesystem", exact: true }).click()
    await expect(rename).toHaveValue("Filesystem 1"); await rename.fill("Shared files"); await rename.press("Enter")
    const fs = page.locator('.desk_computes_menu [data-compute-id]').filter({ has: page.locator(':scope > details > summary', { hasText: "Shared files" }) })
    await expect(fs.getByRole("textbox", { name: "Mount point", exact: true })).toHaveValue("/media/Shared files")
    await fs.getByRole("button", { name: "Connect to folder", exact: true }).click()
    await expect(fs.getByText("Connected · shared-fixture")).toBeVisible()
    const computer = page.locator('.desk_computes_menu [data-compute-id]').filter({ has: page.locator(':scope > details > summary', { hasText: "Test computer" }) })
    await fs.locator(":scope > details > summary").dragTo(computer.locator(":scope > details > summary"))
    await expect(computer.locator('[data-compute-id]')).toHaveCount(1)
    await computer.locator(":scope > details > summary").click()
    const path = page.locator(".desk_wbox_head_path").first(); await path.fill("file:///media/Shared files/shared.txt"); await path.press("Enter")
    await expect(page.locator(".desk_wbox_body_text_input").first()).toHaveValue("Shared mount data")
    await tools.getByRole("button", { name: "Compute", exact: true }).click()
    await expect(rename).toBeVisible(); await rename.fill("Other computer"); await rename.press("Enter")
    const other = page.locator('.desk_computes_menu [data-compute-id]').filter({ has: page.locator(':scope > details > summary', { hasText: "Other computer" }) })
    await computer.locator(":scope > details > summary").dragTo(fs.locator(":scope > details > summary"))
    await other.locator(":scope > details > summary").dragTo(fs.locator(":scope > details > summary"))
    await expect(fs.locator(":scope > details > .desk_side_item_sub > li > [data-compute-id]")).toHaveCount(2)
    await other.locator(":scope > details > summary").click()
    await path.fill("file:///media/Shared files/"); await path.press("Enter")
    await page.locator('.desk_folder_tile[data-path="/media/Shared files/shared.txt"]').click()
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

test("opaque window headers keep inverse controls legible in light and dark modes", async ({ page }) => {
    for (const mode of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: mode }); await open_desk(page)
        const colors = await page.locator(".desk_wbox_head").evaluate(head => ({ background: getComputedStyle(head).backgroundColor, ink: getComputedStyle(head.querySelector(".desk_wbox_head_path")!).color }))
        const luminance = (color: string) => {
            const rgb = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(n => { const value = n / 255; return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4 })
            return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722
        }
        const values = [luminance(colors.background), luminance(colors.ink)].sort((a, b) => a - b)
        expect((values[1] + .05) / (values[0] + .05)).toBeGreaterThan(4.5)
        await expect(page.locator('.desk_wbox_head_mode > button[aria-checked="true"]')).toHaveCSS("color", colors.ink)
        await page.locator(".desk_wbox_head_path").focus()
        await expect(page.locator(".desk_wbox_head_path")).toHaveCSS("background-color", colors.background)
        await page.locator(".desk_wbox_head_path").blur()
        await expect(page.locator(".desk_wbox_head_download")).toBeDisabled()
        await expect(page.locator(".desk_wbox_head_download")).toHaveCSS("opacity", "0.45")
        await page.screenshot({ path: `.cache/window-contrast-${mode}.png` })
    }
})

test("quick conversion windows download their result directly beside Save", async ({ page }) => {
    await page.goto("/desk/jpeg-to-png")
    const windows = page.locator(".desk_wbox"), source = windows.first(), output = windows.nth(1)
    await expect(source.locator(".desk_wbox_body_empty_terminal")).toHaveCount(0)
    const bytes = await page.evaluate(() => { const canvas = document.createElement("canvas"); canvas.width = 20; canvas.height = 12; const ctx = canvas.getContext("2d")!; ctx.fillStyle = "#00b8aa"; ctx.fillRect(0, 0, 20, 12); return canvas.toDataURL("image/jpeg").split(",")[1] })
    await source.locator('input[type="file"]').setInputFiles({ name: "sample.jpeg", mimeType: "image/jpeg", buffer: Buffer.from(bytes, "base64") })
    await expect(output.locator(".desk_wbox_head_download")).toBeEnabled()
    const pending = page.waitForEvent("download")
    await output.locator(".desk_wbox_head_download").click()
    const download = await pending
    expect(download.suggestedFilename()).toMatch(/\.png$/)
    expect([...(await readFile((await download.path())!)).subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    await expect(output.locator(".desk_wbox_head_save + .desk_wbox_head_download")).toHaveCount(1)
})

test("file-only folder picking mounts a device folder at tmp while New Window stays general", async ({ page }) => {
    await page.addInitScript(() => { (window as any).pickedFolders = 0; (window as any).showDirectoryPicker = async () => {
        (window as any).pickedFolders++
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("picked-folder", { create: true }), writer = await (await dir.getFileHandle("picked.txt", { create: true })).createWritable()
        await writer.write("Picked device file"); await writer.close(); return dir
    } })
    await page.goto("/desk/view")
    const first = page.locator(".desk_wbox").first()
    await expect(first.locator(".desk_wbox_body_empty_terminal")).toHaveCount(0)
    await first.getByRole("button", { name: "Open folder", exact: true }).click()
    await expect(first.locator('.desk_folder_tile[data-path="/tmp/picked.txt"]')).toBeVisible()
    await expect(first.locator(".desk_wbox_head_download")).toBeDisabled()
    const source_path = first.locator(".desk_wbox_head_path"); await source_path.fill(""); await source_path.press("Enter")
    await first.locator('input[type="file"]').setInputFiles({ name: "picked.txt", mimeType: "text/plain", buffer: Buffer.from("Uploaded source") })
    await expect(first.locator(".desk_wbox_body_text_input")).toHaveValue("Uploaded source")
    expect(await page.evaluate(async () => (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("picked-folder")).getFileHandle("picked.txt")).getFile()).text())).toBe("Picked device file")
    await page.keyboard.press("Control+Enter")
    const next = page.locator(".desk_wbox").nth(1)
    await expect(next.locator(".desk_wbox_body_empty_terminal")).toBeVisible()
    await next.getByRole("button", { name: "Open folder", exact: true }).click()
    expect(await page.evaluate(() => (window as any).pickedFolders)).toBe(1)
    await expect(next.locator(".desk_wbox_head_path")).toHaveValue("file:///home/user")
})

test("outlined mount fields replace Personal Home and accept home and root mounts", async ({ page }) => {
    await page.addInitScript(() => { (window as any).showDirectoryPicker = async () => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("root-mount", { create: true }), writer = await (await dir.getFileHandle("marker.txt", { create: true })).createWritable()
        await writer.write("Root-owned mount"); await writer.close(); return dir
    } })
    await open_desk(page); await side(page, "computes")
    await expect(page.locator('[data-compute-id="vfs"] > details > summary')).toContainText("Shared Computer")
    const tools = page.locator('[data-options-for="desk:computes"]')
    await expect(tools).not.toContainText("Personal Home")
    await tools.getByRole("button", { name: "Compute", exact: true }).click()
    const name = page.locator(".desk_computes_menu .desk_item_rename")
    await expect(name).toHaveValue("Computer 1"); await name.press("Enter")
    const computer = page.locator('[data-compute-id]').filter({ has: page.locator(':scope > details > summary > h3', { hasText: /^Computer 1$/ }) })
    const path = page.locator(".desk_wbox_head_path").first(); await path.fill("file:///srv"); await path.press("Enter")
    await expect(page.locator('.desk_wbox[data-plugin="folder"]')).toHaveCount(1)
    await expect(page.locator('.desk_folder_tile[data-path="/srv/blogs"]')).toHaveCount(0)
    await tools.getByRole("button", { name: "Filesystem", exact: true }).click(); await name.press("Enter")
    const fs = page.locator('[data-compute-id]').filter({ has: page.locator(':scope > details > summary > h3', { hasText: /^Filesystem 1$/ }) }), mount = fs.getByRole("textbox", { name: "Mount point", exact: true }), home = fs.getByRole("button", { name: "Mount at user home", exact: true })
    await expect(home).toHaveAttribute("aria-pressed", "false"); await home.click(); await expect(mount).toHaveValue("/home/user"); await expect(home).toHaveAttribute("aria-pressed", "true")
    await mount.fill("/"); await mount.press("Tab"); await expect(home).toHaveAttribute("aria-pressed", "false")
    await fs.getByRole("button", { name: "Connect to folder", exact: true }).click()
    await expect(fs.getByText("Connected · root-mount")).toBeVisible()
    await fs.locator(":scope > details > summary").dragTo(computer.locator(":scope > details > summary"))
    await computer.locator(":scope > details > summary").click()
    await path.fill("file:///marker.txt"); await path.press("Enter")
    await expect(page.locator(".desk_wbox_body_text_input")).toHaveValue("Root-owned mount")
    const router = page.locator('[data-router-id]').first(); await router.locator(":scope > details > summary").click()
    const field = router.locator(".desk_outlined_field").first()
    await expect(field).toHaveCSS("border-top-style", "solid")
    await expect(field.locator("label")).toHaveCSS("position", "absolute")
    const size = (await field.boundingBox())!, side_width = (await page.locator(".desk_side").boundingBox())!.width
    expect(size.width).toBeLessThan(side_width)
    await page.screenshot({ path: ".cache/outlined-computes.png" })
})

test("named drive mounts follow names until customized and appear in the root media area", async ({ page }) => {
    await page.addInitScript(() => { (window as any).showDirectoryPicker = async () => { const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle("media-fixture", { create: true }), writer = await (await dir.getFileHandle("hello.txt", { create: true })).createWritable(); await writer.write("Mounted media bytes"); await writer.close(); return dir } })
    await open_desk(page); await side(page, "computes")
    const tools = page.locator('[data-options-for="desk:computes"]'), rename = page.locator(".desk_computes_menu .desk_item_rename")
    await tools.getByRole("button", { name: "Filesystem", exact: true }).click(); await expect(rename).toHaveValue("Filesystem 1"); await rename.fill("Archive Drive"); await rename.press("Enter")
    const fs = page.locator('.desk_computes_menu [data-compute-id]').filter({ has: page.locator(':scope > details > summary', { hasText: "Archive Drive" }) }), mount = fs.getByRole("textbox", { name: "Mount point", exact: true })
    await expect(mount).toHaveValue("/media/Archive Drive")
    await fs.getByRole("button", { name: "Connect to folder", exact: true }).click()
    const computer = page.locator('.desk_computes_menu [data-compute-id="vfs"]')
    await fs.locator(":scope > details > summary").dragTo(computer.locator(":scope > details > summary"))
    await page.locator('.desk_side_tabs_drop[data-path="file:///"] > summary').click()
    if (await page.locator("#desk").getAttribute("data-display-mode") !== "map") await page.locator(".desk_side_mode").click()
    await page.locator(".desk_map_breadcrumbs").getByRole("button", { name: "/", exact: true }).click()
    await expect(page.locator('[data-map-id="file:/media"] [data-map-open-path="/media/Archive Drive"]')).toBeVisible()
    await page.screenshot({ path: ".cache/map-root-mounted-drive.png" })
    await side(page, "computes")
    await fs.locator(":scope > details > summary").click(); await tools.getByRole("button", { name: "Rename", exact: true }).click(); await rename.fill("Renamed Drive"); await rename.press("Enter")
    const renamed = page.locator('.desk_computes_menu [data-compute-id]').filter({ has: page.locator(':scope > details > summary', { hasText: "Renamed Drive" }) }), custom = renamed.getByRole("textbox", { name: "Mount point", exact: true })
    await expect(custom).toHaveValue("/media/Renamed Drive"); await custom.fill("/mnt/custom"); await custom.press("Tab")
    await tools.getByRole("button", { name: "Rename", exact: true }).click(); await rename.fill("Final Drive"); await rename.press("Enter")
    const final = page.locator('.desk_computes_menu [data-compute-id]').filter({ has: page.locator(':scope > details > summary', { hasText: "Final Drive" }) })
    await expect(final.getByRole("textbox", { name: "Mount point", exact: true })).toHaveValue("/mnt/custom")
    await page.reload(); await side(page, "computes"); await final.locator(":scope > details > summary").click(); await expect(final.getByRole("textbox", { name: "Mount point", exact: true })).toHaveValue("/mnt/custom")
})

test("mounted folder maps survive remounts and browsing never writes root or nested layouts", async ({ page }) => {
    test.setTimeout(120000)
    await page.addInitScript(() => { (window as any).showDirectoryPicker = async () => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("portable-layout-fixture", { create:true })
        const child = await dir.getDirectoryHandle("Child",{create:true}); await dir.getDirectoryHandle("Fresh",{create:true})
        for (const [folder,name,body] of [[dir,"hello.txt","Hello"],[child,"nested.txt","Nested"]] as const) { const writer=await (await folder.getFileHandle(name,{create:true})).createWritable(); await writer.write(body); await writer.close() }
        for (const [folder,positions] of [[dir,{"file:./Child":{x:360,y:200,width:240,height:160,preview:true},"file:./hello.txt":{x:40,y:40,width:200,height:40}}],[child,{"file:./nested.txt":{x:280,y:160,width:240,height:80}}]] as const) {
            try { await folder.getFileHandle(".jazu-desktop.json") } catch { const writer=await (await folder.getFileHandle(".jazu-desktop.json",{create:true})).createWritable(); await writer.write(JSON.stringify({version:1,positions,routes:{},decorations:[]})); await writer.close() }
        }
        return dir
    } })
    await open_desk(page); await side(page,"computes")
    const tools=page.locator('[data-options-for="desk:computes"]'), rename=page.locator(".desk_computes_menu .desk_item_rename")
    await tools.getByRole("button",{name:"Filesystem",exact:true}).click(); await rename.press("Enter")
    const fs=page.locator('.desk_computes_menu [data-compute-id]').filter({has:page.locator(':scope > details > summary',{hasText:"Filesystem 1"})})
    await fs.getByRole("button",{name:"Connect to folder",exact:true}).click()
    await expect(fs.getByText("Connected · portable-layout-fixture")).toBeVisible()
    const original=await page.evaluate(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle("portable-layout-fixture"); const read=async(d:FileSystemDirectoryHandle)=>{const f=await(await d.getFileHandle(".jazu-desktop.json")).getFile();return {text:await f.text(),modified:f.lastModified}};return [await read(dir),await read(await dir.getDirectoryHandle("Child"))]})
    // Focus the filesystem directly: its slash is not the Shared Computer root.
    await fs.locator(":scope > details > summary").click(); await page.locator('.desk_side_tabs_drop[data-path="file:///"] > summary').click()
    if(await page.locator("#desk").getAttribute("data-display-mode")!=="map") await page.locator(".desk_side_mode").click()
    await expect(page.locator('[data-map-id="file:/Child"]')).toHaveCSS("left","360px"); await expect(page.locator(".desk_map_group_title")).toHaveCount(0)
    await expect(page.locator('[data-map-open-path="/Child/nested.txt"]')).toHaveCSS("left","280px")
    await page.locator('[data-map-id="file:/Fresh"] > .desk_map_node_head > .desk_map_node_name').click()
    await expect(page.locator(".desk_map_breadcrumbs")).toContainText("Fresh/")
    await page.locator(".desk_map_breadcrumbs").getByRole("button",{name:"/",exact:true}).click()
    expect(await page.evaluate(async()=>{const fresh=await(await(await navigator.storage.getDirectory()).getDirectoryHandle("portable-layout-fixture")).getDirectoryHandle("Fresh");try{await fresh.getFileHandle(".jazu-desktop.json");return true}catch{return false}})).toBe(false)

    await page.locator('[data-map-id="file:/Child"] > .desk_map_node_head > .desk_map_node_name').click(); await expect(page.locator('[data-map-id="file:/Child/nested.txt"]')).toHaveCSS("top","160px")
    await page.locator(".desk_map_breadcrumbs").getByRole("button",{name:"/",exact:true}).click()
    await page.locator('[data-map-id="file:/hello.txt"] > .desk_map_node_head > .desk_map_node_name').click(); await expect(page.locator(".desk_wbox_body_text_input")).toHaveValue("Hello")
    await side(page,"computes")
    const computer=page.locator('.desk_computes_menu [data-compute-id="vfs"]')
    await fs.locator(":scope > details > summary").dragTo(computer.locator(":scope > details > summary")); await computer.locator(":scope > details > summary").click(); await page.locator('.desk_side_tabs_drop[data-path="file:///"] > summary').click()
    if(await page.locator("#desk").getAttribute("data-display-mode")!=="map") await page.locator(".desk_side_mode").click()
    await page.locator(".desk_map_breadcrumbs").getByRole("button",{name:"/",exact:true}).click()
    await page.locator('[data-map-id="file:/media"] > .desk_map_node_head > .desk_map_node_name').click(); await page.locator('[data-map-id="file:/media/Filesystem 1"] > .desk_map_node_head > .desk_map_node_name').click()
    await expect(page.locator('[data-map-id="file:/media/Filesystem 1/Child"]')).toHaveCSS("left","360px")
    await page.locator('[data-map-id="file:/media/Filesystem 1/Child"] > .desk_map_node_head > .desk_map_node_name').click(); await expect(page.locator('[data-map-id="file:/media/Filesystem 1/Child/nested.txt"]')).toHaveCSS("left","280px")
    await side(page,"computes"); await fs.locator(":scope > details > summary").click(); const mount=fs.getByRole("textbox",{name:"Mount point",exact:true}); await mount.fill("/mnt"); await mount.press("Tab"); await computer.locator(":scope > details > summary").click(); await page.locator('.desk_side_tabs_drop[data-path="file:///"] > summary').click()
    await page.locator(".desk_map_breadcrumbs").getByRole("button",{name:"/",exact:true}).click(); await page.locator('[data-map-id="file:/mnt"] > .desk_map_node_head > .desk_map_node_name').click()
    await expect(page.locator('[data-map-id="file:/mnt/Child"]')).toHaveCSS("left","360px"); await page.locator('[data-map-id="file:/mnt/Child"] > .desk_map_node_head > .desk_map_node_name').click(); await expect(page.locator('[data-map-id="file:/mnt/Child/nested.txt"]')).toHaveCSS("left","280px")
    const after=await page.evaluate(async()=>{const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle("portable-layout-fixture"); const read=async(d:FileSystemDirectoryHandle)=>{const f=await(await d.getFileHandle(".jazu-desktop.json")).getFile();return {text:await f.text(),modified:f.lastModified}};return [await read(dir),await read(await dir.getDirectoryHandle("Child"))]})
    expect(after).toEqual(original)
    await page.getByRole("button",{name:"Edit map",exact:true}).click()
    const nested=page.locator('[data-map-id="file:/mnt/Child/nested.txt"]'); await nested.focus(); await page.keyboard.press("Shift+ArrowRight")
    await expect.poll(()=>page.evaluate(async()=>{const dir=await(await(await navigator.storage.getDirectory()).getDirectoryHandle("portable-layout-fixture")).getDirectoryHandle("Child");return JSON.parse(await(await(await dir.getFileHandle(".jazu-desktop.json")).getFile()).text()).positions["file:./nested.txt"]?.x})).toBe(320)
    expect(await page.evaluate(async()=>{const dir=await(await navigator.storage.getDirectory()).getDirectoryHandle("portable-layout-fixture");return (await(await dir.getFileHandle(".jazu-desktop.json")).getFile()).text()})).toBe(original[0].text)

    expect(await page.evaluate(async()=>{const dir=await(await navigator.storage.getDirectory()).getDirectoryHandle("portable-layout-fixture");const names:string[]=[];for await(const entry of dir.values()) names.push(entry.name);return names})).not.toContain(".jazu-desktop.backups")
})
