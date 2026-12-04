/** End-to-end menu head geometry, manual/automatic maps, tab changes and window restoration. */
import { test, expect, type Page } from "./desk_fixture.ts"
import { parseHTML } from "linkedom"

async function fixture(page: Page, initial = false, manual_kind?: string): Promise<void> {
    await page.route(/\/desk\/?$/, async route => {
        const response = await route.fetch()
        const { document } = parseHTML(await response.text())
        const desk = document.querySelector("#desk")!
        if (initial) desk.setAttribute("data-map-initial", "")
        document.querySelector(".desk_side_info")!.textContent = "A long description that wraps across many lines. ".repeat(12)
        const auto = document.createElement("details")
        document.querySelectorAll(".desk_map").forEach(map => map.remove())
        auto.dataset.mapKind = "windows"; auto.className = "desk_map"; auto.setAttribute("data-map-auto", ""); auto.setAttribute("data-map-layout", "graph")
        document.querySelector(".desk_side_page")!.append(auto)
        const tabs = document.querySelector(".desk_side_tabs_ul")!
        const side = document.querySelector(".desk_side")!
        for (const [name, has_map] of [["Manual", true], ["No map", false]] as const) {
            const li = document.createElement("li"), tab = document.createElement("details"), summary = document.createElement("summary")
            tab.className = "desk_side_tabs_drop"; tab.setAttribute("name", "desk_side_tab"); summary.textContent = name
            tab.append(summary); li.append(tab); tabs.append(li)
            const panel = document.createElement("div"); panel.className = "desk_side_page"
            if (has_map) {
                const map = document.createElement("details"); map.className = "desk_map"; map.setAttribute("data-map-layout", "tree")
                if (manual_kind) map.setAttribute("data-map-kind", manual_kind)
                const node = document.createElement("li"); node.setAttribute("data-map-node", "authored"); node.setAttribute("data-map-x", "45"); node.setAttribute("data-map-y", "50")
                const label = document.createElement("span"); label.className = "desk_map_label"
                const link = document.createElement("a"); link.href = "window:1"; link.textContent = "Original window"
                label.append(link); node.append(label); map.append(node); panel.append(map)
            }
            side.append(panel)
        }
        await route.fulfill({ response, body: document.toString() })
    })
    await page.goto("/desk")
}

test("menu description grows above tabs; maps pan, zoom, follow tabs and restore windows", async ({ page }) => {
    await fixture(page)
    await page.locator("#head_menu > summary").click()
    const info = await page.locator(".desk_side_info").boundingBox()
    const tabs = await page.locator(".desk_side_tabs").boundingBox()
    expect(info).not.toBeNull(); expect(tabs).not.toBeNull()
    expect(info!.y + info!.height).toBeLessThanOrEqual(tabs!.y + 1)
    const button = page.locator(".desk_side_mode"), windows = page.locator(".desk > .desk_wbox")
    const count = await windows.count()
    await button.click()
    await expect(button).toHaveAttribute("aria-label", "Windows")
    await expect(windows.first()).toBeHidden()
    await expect(page.locator('[data-map-id="window:1"]')).toBeVisible()
    await page.locator('[data-map-action="in"]').click()
    const canvas = page.locator(".desk_map_canvas")
    await expect(canvas).toHaveCSS("transform", /matrix\(1\.2,/)
    const surface = page.locator(".desk_map_surface")
    await surface.focus(); await page.keyboard.press("ArrowLeft")
    await page.locator('[data-map-action="reset"]').click()
    await expect(canvas).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)")
    await page.getByText("Manual", { exact: true }).click()
    await expect(page.locator('[data-map-id="authored"]')).toHaveCSS("left", "40px")
    await expect(page.locator('[data-map-id="window:1"]')).toHaveCount(0)
    await page.getByRole("link", { name: "Original window" }).click()
    await expect(windows.first()).toBeVisible()
    await expect(button).toHaveAttribute("aria-label", "Map")
    await button.click()
    await page.getByText("No map", { exact: true }).click()
    await expect(button).toBeDisabled()
    await expect(page.locator(".desk_map_view")).toBeHidden()
    await expect(windows.first()).toBeVisible()
    await expect(windows).toHaveCount(count)
})

test("initial map mode exits when a window tab is activated and rehydrates after navigation", async ({ page }) => {
    await fixture(page, true)
    await expect(page.locator("#desk")).toHaveAttribute("data-display-mode", "map")
    await page.locator("#head_tabs a[data-desk-tab]").first().click()
    await expect(page.locator("#desk")).toHaveAttribute("data-display-mode", "window")
    await expect(page.locator(".desk > .desk_wbox").first()).toBeVisible()
    await page.reload()
    await expect(page.locator(".desk_map_view")).toHaveCount(1)
    await expect(page.locator("#desk")).toHaveAttribute("data-display-mode", "map")
})

test("portrait map supports pointer panning and window creation returns to window mode", async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 900 })
    await fixture(page, true)
    const surface = page.locator(".desk_map_surface"), canvas = page.locator(".desk_map_canvas")
    const rect = (await surface.boundingBox())!
    const x = rect.x + rect.width - 25, y = rect.y + 125
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - 60, y - 40); await page.mouse.up()
    await expect(canvas).toHaveCSS("transform", "matrix(1, 0, 0, 1, -60, -40)")
    await page.keyboard.press("Control+Enter")
    await expect(page.locator("#desk")).toHaveAttribute("data-display-mode", "window")
    await expect(page.locator(".desk > .desk_wbox:visible")).toHaveCount(1)
})

test("map node placement persists by menu and follows pointer and keyboard movement", async ({ page }) => {
    await fixture(page)
    await page.locator("#head_menu > summary").click()
    await page.getByText("Manual", { exact: true }).click()
    await page.locator(".desk_side_mode").click()
    const card = page.locator('[data-map-id="authored"]')
    const rect = (await card.boundingBox())!
    await page.mouse.move(rect.x + 60, rect.y + 12); await page.mouse.down()
    await page.mouse.move(rect.x + 110, rect.y + 42); await page.mouse.up()
    await expect(card).toHaveCSS("left", "80px")
    await expect(card).toHaveCSS("top", "80px")
    await card.locator("a").focus()
    await page.keyboard.press("Shift+ArrowRight")
    await expect(card).toHaveCSS("left", "120px")
    await page.reload()
    await page.locator("#head_menu > summary").click()
    await page.getByText("Manual", { exact: true }).click()
    await page.locator(".desk_side_mode").click()
    await expect(card).toHaveCSS("left", "120px")
    await expect(card).toHaveCSS("top", "80px")
})

test("automatic maps bind live processes and restore their existing terminal", async ({ page }) => {
    await page.goto("/desk")
    const source = page.locator(".desk_wbox_head_path").first()
    await source.fill("pid:"); await source.press("Enter")
    await expect(page.locator(".xterm-screen")).toBeVisible({ timeout: 45000 })
    await page.locator("#head_menu > summary").click()
    await page.locator(".desk_side_mode").click()
    await page.locator('.desk_side_tabs_drop[data-path="desk:windows"] > summary').click()
    const process = page.locator('[data-map-id^="pid:"]')
    await expect(process).toHaveCount(1)
    await expect(process.locator("a")).toHaveAttribute("href", /^pid:\d+$/)
    await process.locator("a").click()
    await expect(page.locator(".desk > .desk_wbox")).toHaveCount(1)
    await expect(page.locator(".xterm-screen")).toBeVisible()
    await expect(source).toHaveValue(/^pid:/)
})

async function select_menu(page: Page, name: string): Promise<void> {
    if (!await page.locator("#head_menu").evaluate(node => node.hasAttribute("open"))) await page.locator("#head_menu > summary").click()
    const tab = page.locator(`.desk_side_tabs_drop[data-path="${name}"]`)
    if (!await tab.evaluate(node => node.hasAttribute("open"))) await tab.locator(":scope > summary").click()
}
async function map_on(page: Page): Promise<void> { if (await page.locator("#desk").getAttribute("data-display-mode") !== "map") await page.locator(".desk_side_mode").click() }

async function draw_rectangle(page: Page): Promise<void> {
    await page.locator('[data-map-action="rectangle"]').click()
    const rect = (await page.locator(".desk_map_surface").boundingBox())!
    await page.mouse.move(rect.x + 100, rect.y + rect.height - 220); await page.mouse.down(); await page.mouse.move(rect.x + 300, rect.y + rect.height - 140, { steps: 5 }); await page.mouse.up()
}

test("Files root groups are editable and mouse rectangles use dragged bounds and persistent paint", async ({ page }) => {
    await page.goto("/desk"); await select_menu(page, "file:///"); await map_on(page)
    await page.locator(".desk_map_breadcrumbs").getByRole("button", { name: "/", exact: true }).click()
    await expect(page.locator(".desk_map_group_title")).toHaveText(["User Data", "Packages", "Configurations", "System", "Storage"])
    await expect(page.locator('[data-map-id="file:/net"]')).toHaveCount(0)
    await expect(page.locator('[data-map-id="file:/home"] > .desk_map_icon')).not.toHaveText("")
    await page.locator('[data-map-action="rectangle"]').click(); await expect(page.locator(".desk_map_decoration_rectangle")).toHaveCount(5)
    await page.keyboard.press("Escape"); await draw_rectangle(page)
    const box = page.locator(".desk_map_decoration_rectangle[data-selected]")
    await expect(box).toHaveCSS("width", "200px"); await expect(box).toHaveCSS("height", "80px")
    await expect(box).toHaveCSS("border-top-color", "rgb(11, 42, 66)")
    await page.getByLabel("Decoration color", { exact: true }).fill("#aa2244"); await page.getByLabel("Decoration color", { exact: true }).dispatchEvent("input")
    await expect(box).toHaveCSS("background-color", "rgb(170, 34, 68)")
    await page.getByRole("combobox", { name: "Rectangle border", exact: true }).selectOption("none"); await expect(box).toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)")
    await page.getByRole("combobox", { name: "Rectangle border", exact: true }).selectOption("custom")
    await page.getByLabel("Border color", { exact: true }).fill("#2244aa"); await page.getByLabel("Border color", { exact: true }).dispatchEvent("input"); await expect(box).toHaveCSS("border-top-color", "rgb(34, 68, 170)")
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("jazu:map:v2:")).some(key => JSON.parse(localStorage.getItem(key)!).decorations.some((item: any) => item.border === "#2244aa" && item.fill)))).toBe(true)
    const id = await box.getAttribute("data-map-decoration")
    await page.screenshot({ path: ".cache/map-root-groups.png" })
    await page.reload(); await select_menu(page, "file:///"); await map_on(page); await page.locator(".desk_map_breadcrumbs").getByRole("button", { name: "/", exact: true }).click()
    await expect(page.locator(".desk_map_group_title")).toHaveCount(5); await expect(page.locator(`[data-map-decoration="${id}"]`)).toHaveCSS("background-color", "rgb(170, 34, 68)"); await expect(page.locator(`[data-map-decoration="${id}"]`)).toHaveCSS("border-top-color", "rgb(34, 68, 170)")
})

test("touch and keyboard rectangle activation insert a default box with a theme border", async ({ page }) => {
    await page.goto("/desk/network"); await expect(page.locator(".desk_map_node").first()).toBeVisible()
    const button = page.locator('[data-map-action="rectangle"]')
    await button.dispatchEvent("pointerup", { pointerType: "touch" }); await button.dispatchEvent("click", { detail: 1 })
    await expect(page.locator(".desk_map_decoration_rectangle")).toHaveCount(1); await expect(button).toHaveAttribute("aria-pressed", "false")
    await button.focus(); await button.press("Enter"); await expect(page.locator(".desk_map_decoration_rectangle")).toHaveCount(2)
    await expect(page.locator(".desk_map_decoration_rectangle").last()).toHaveCSS("width", "240px")
    await page.emulateMedia({ colorScheme: "dark" }); await expect(page.locator(".desk_map_decoration_rectangle").last()).toHaveCSS("border-top-color", "rgb(230, 250, 255)")
})

test("Files previews are opt-in and embedded directories open around their clicked position", async ({ page }) => {
    await page.goto("/desk")
    await page.evaluate(async () => { const root = await navigator.storage.getDirectory(), folder = await root.getDirectoryHandle("Preview folder", { create: true }), child = await folder.getDirectoryHandle("Child", { create: true }); for (const [dir, name, data] of [[folder, "code.js", "const preview = true;"], [child, "note.txt", "Nested desktop"]] as const) { const writer = await (await dir.getFileHandle(name, { create: true })).createWritable(); await writer.write(data); await writer.close() }; const writer = await (await folder.getFileHandle(".jazu-desktop.json", { create: true })).createWritable(); await writer.write(JSON.stringify({ version: 1, positions: {}, routes: {}, decorations: [{ id: "photo", x: 280, y: 80, width: 80, height: 80, kind: "image", text: "Reference", color: "#123456", image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9v8AAAAASUVORK5CYII=" }] })); await writer.close() })
    await select_menu(page, "file:///"); await map_on(page)
    const folder = page.locator('[data-map-id="file:/home/user/Preview folder"]')
    await expect(folder.locator(".desk_map_subdesk")).toHaveCount(0)
    const handle = (await folder.locator(".desk_map_resize").boundingBox())!; await page.mouse.move(handle.x + 8, handle.y + 8); await page.mouse.down(); await page.mouse.move(handle.x + 208, handle.y + 208); await page.mouse.up()
    await folder.locator(".desk_map_preview_toggle").click(); await expect(folder.locator(".desk_map_subdesk_node")).toHaveCount(2); await expect(folder.locator(".desk_map_decoration_image img")).toBeVisible()
    const child = folder.locator('[data-map-open-path="/home/user/Preview folder/Child"]'), origin = (await child.boundingBox())!, surface = (await page.locator(".desk_map_surface").boundingBox())!
    await child.click(); await expect(page.locator('[data-map-id="file:/home/user/Preview folder/Child/note.txt"]')).toBeVisible()
    expect(Number(await page.locator(".desk_map_view").getAttribute("data-map-transition-x"))).toBeCloseTo(origin.x + origin.width / 2 - surface.x, 0)
    await expect(page.locator(".desk_map_breadcrumbs")).toHaveText("/home/user/Preview folder/Child/")
    await page.locator(".desk_map_breadcrumbs").getByRole("button", { name: "Preview folder/", exact: true }).click()
    const code = page.locator('[data-map-id="file:/home/user/Preview folder/code.js"]'); await code.locator(".desk_map_preview_toggle").click(); await expect(code.locator("pre.desk_map_preview")).toHaveText("const preview = true;")
    await page.locator(".desk_map_breadcrumbs").getByRole("button", { name: "user/", exact: true }).click(); await expect(folder.locator(".desk_map_preview_toggle")).toHaveAttribute("aria-pressed", "true")
    await expect(folder.locator('[data-map-open-path="/home/user/Preview folder/code.js"] pre')).toHaveText("const preview = true;")
    await page.screenshot({ path: ".cache/map-folder-preview.png" })
})

test("compute field focus follows its outline and the final menu tab has no trailing border", async ({ page }) => {
    await page.goto("/desk"); await select_menu(page, "desk:computes")
    await page.locator('[data-compute-id="vfs"] > details > summary').click()
    const input = page.locator('[data-compute-id="vfs"]').getByLabel("IP address", { exact: true }), field = input.locator("xpath=../..")
    await input.focus(); await expect(input).toHaveCSS("outline-style", "none"); await expect(field).toHaveCSS("outline-style", "solid")
    const label = (await field.locator("label").boundingBox())!, value = (await input.boundingBox())!
    expect(value.y).toBeGreaterThanOrEqual(label.y + label.height - 2); expect((await field.boundingBox())!.height).toBeLessThanOrEqual(42)
    await page.locator(".desk_side_tabs_ul > li").last().evaluate(node => node.remove())
    const last = page.locator(".desk_side_tabs_ul > li").last(); await expect(last).toContainText("Windows"); await expect(last).toHaveCSS("border-right-width", "0px"); await expect(last.locator("summary")).toHaveCSS("border-right-width", "0px")
    await page.screenshot({ path: ".cache/map-compute-fields.png" })
    await page.setViewportSize({ width: 390, height: 844 }); await input.focus()
    await page.screenshot({ path: ".cache/map-compute-fields-portrait.png" })
    await expect.poll(async () => { const rect = (await field.boundingBox())!; return rect.x + rect.width }).toBeLessThanOrEqual(390)
    const compact = (await field.boundingBox())!
    expect(compact.x).toBeGreaterThanOrEqual(0); expect(compact.x + compact.width).toBeLessThanOrEqual(390); expect(compact.height).toBeLessThanOrEqual(42)
})

test("compute controls stay compact and automatically update their parent router", async ({ page }) => {
    await page.goto("/desk/network"); await select_menu(page, "desk:computes")
    const router = page.locator('[data-router-id="router-1"]'); await router.locator(":scope > details > summary").click()
    await expect(router.getByLabel("Router name", { exact: true })).toHaveCount(0); await expect(router.getByRole("button", { name: "Apply router" })).toHaveCount(0)
    await router.getByLabel("Internet", { exact: true }).uncheck(); await expect(router).toContainText("Internet: disabled")
    await router.getByLabel("Gateway", { exact: true }).fill("192.168.5.1"); await router.getByLabel("Gateway", { exact: true }).press("Tab")
    await expect(router).toContainText("Gateway: 192.168.5.1")
    const computer = page.locator('[data-compute-id="vfs"]'); await computer.locator(":scope > details > summary").click()
    await expect(computer.getByRole("combobox")).toHaveCount(0); await expect(computer.getByRole("button", { name: "Connect", exact: true })).toHaveCount(0)
    const ip = computer.getByLabel("IP address", { exact: true }); await ip.fill("192.168.5.8"); await ip.press("Tab"); await expect(computer).toContainText("192.168.5.8")
    expect((await computer.locator(".desk_outlined_field").boundingBox())!.height).toBeLessThan(40)
    await page.reload(); await select_menu(page, "desk:computes"); await router.locator(":scope > details > summary").click(); await expect(router.getByLabel("Internet", { exact: true })).not.toBeChecked()
})

test("Files is a resizable directory desktop with previews, breadcrumbs and per-folder layout files", async ({ page }) => {
    await page.goto("/desk")
    await page.evaluate(async () => { const root = await navigator.storage.getDirectory(), folder = await root.getDirectoryHandle("Map folder", { create: true }); for (const [directory, name, value] of [[root, "note #1.txt", "Home note"], [folder, "nested.txt", "Nested note"]] as const) { const writer = await (await directory.getFileHandle(name, { create: true })).createWritable(); await writer.write(value); await writer.close() }; const writer = await (await root.getFileHandle("pixel.png", { create: true })).createWritable(); await writer.write(Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9v8AAAAASUVORK5CYII="), c => c.charCodeAt(0))); await writer.close() })
    await select_menu(page, "file:///"); await map_on(page)
    const note = page.locator('[data-map-id="file:/home/user/note #1.txt"]'), folder = page.locator('[data-map-id="file:/home/user/Map folder"]')
    await expect(note).toBeVisible(); await expect(note).toHaveCSS("width", "120px"); await expect(note).toHaveCSS("height", "40px")
    await expect(page.locator('[data-map-id="file:/home/user/Map folder/nested.txt"]')).toHaveCount(0)
    await expect(page.locator('[data-map-id="file:/home/user/pixel.png"] .desk_map_preview')).toHaveCount(0)
    await page.locator('[data-map-id="file:/home/user/pixel.png"] .desk_map_preview_toggle').click()
    await expect(page.locator('[data-map-id="file:/home/user/pixel.png"] .desk_map_preview')).toBeVisible()
    await expect(page.locator(".desk_map_port")).toHaveCount(0)
    const before = (await note.boundingBox())!; await page.mouse.move(before.x + 80, before.y + 15); await page.mouse.down(); await page.mouse.move(before.x + 165, before.y + 97); await page.mouse.up()
    const left = await note.evaluate(node => node.style.left), top = await note.evaluate(node => node.style.top)
    expect(parseFloat(left) % 40).toBe(0); expect(parseFloat(top) % 40).toBe(0)
    const handle = (await note.locator(".desk_map_resize").boundingBox())!; await page.mouse.move(handle.x + 8, handle.y + 8); await page.mouse.down(); await page.mouse.move(handle.x - 72, handle.y + 8); await page.mouse.up(); await expect(note).toHaveCSS("width", "40px")
    await expect.poll(() => page.evaluate(async () => JSON.parse(await (await (await navigator.storage.getDirectory()).getFileHandle(".jazu-desktop.json")).getFile().then(file => file.text())).positions["file:/home/user/note #1.txt"]?.width)).toBe(40)
    await folder.locator("a").click(); await expect(page.locator('[data-map-id="file:/home/user/Map folder/nested.txt"]')).toBeVisible(); await expect(note).toHaveCount(0)
    await page.locator(".desk_map_breadcrumbs").getByRole("button", { name: "user/", exact: true }).click(); await expect(note).toHaveCSS("left", left); await expect(note).toHaveCSS("top", top); await expect(note).toHaveCSS("width", "40px")
    await note.focus(); await page.keyboard.press("Enter"); await expect(page.locator(".desk_wbox_body_text_input")).toHaveValue("Home note"); await map_on(page)
    await page.locator(".desk_map_breadcrumbs").getByRole("button", { name: "/", exact: true }).click(); await expect(page.locator('[data-map-id="file:/srv"]')).toBeVisible()
})

test("grid ports reconnect computers and connector segments retain user-defined elbows", async ({ page }) => {
    await page.goto("/desk/network"); await select_menu(page, "desk:computes")
    await page.locator('[data-options-for="desk:computes"]').getByRole("button", { name: "Router", exact: true }).click()
    await page.locator(".desk_item_rename").press("Enter")
    const router_id = await page.locator('[data-router-id]').filter({ hasText: "Router 2" }).getAttribute("data-router-id")
    const source = page.locator(`[data-map-id="entry:${router_id}"]`), target = page.locator('[data-map-id="entry:vfs"]')
    await expect(source).toHaveCSS("width", "160px"); await expect(source).toHaveCSS("height", "120px")
    const out = (await source.locator('[data-map-port="out"]').boundingBox())!, input = (await target.locator('[data-map-port="in"]').boundingBox())!
    await page.mouse.move(out.x + 5, out.y + 5); await page.mouse.down(); await page.mouse.move(input.x + 5, input.y + 5, { steps: 8 }); await page.mouse.up()
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("jazu:network")!).clients.vfs.router)).toBe(router_id)
    const edge = page.locator(`path[data-map-edge="entry:${router_id}→entry:vfs"]`); await expect(edge).toHaveCount(1)
    const original = await edge.getAttribute("d"), segment = page.locator(`path[data-map-route="entry:${router_id}→entry:vfs"]`).first()
    const point = await segment.evaluate((node: SVGPathElement) => { const point = node.getPointAtLength(node.getTotalLength() / 2).matrixTransform(node.getScreenCTM()!); return { x: point.x, y: point.y } })
    await page.mouse.move(point.x, point.y); await page.mouse.down(); await page.mouse.move(point.x, point.y + 81); await page.mouse.up()
    await expect(edge).not.toHaveAttribute("d", original!); const edited = await edge.getAttribute("d")
    await expect(page.locator(".desk_map_view")).toHaveCSS("backdrop-filter", "none")
    const grid = page.locator(".desk_map_grid"); await expect(grid).toHaveCSS("background-size", /^40px 40px/); await page.locator('[data-map-action="in"]').click(); await expect(grid).toHaveCSS("background-size", /^48px 48px/)
    await page.reload(); await expect(edge).toHaveAttribute("d", edited!)
})

test("map decorations persist image, rectangle and editable text independently of resources", async ({ page }) => {
    await page.goto("/desk/network"); await expect(page.locator(".desk_map_node").first()).toBeVisible()
    await draw_rectangle(page); await page.locator('[data-map-action="text"]').click()
    await page.getByRole("textbox", { name: "Map annotation", exact: true }).fill("Office network")
    await page.getByRole("textbox", { name: "Map annotation", exact: true }).press("Tab")
    await page.locator('.desk_map_tools input[type="file"]').setInputFiles({ name: "pixel.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9v8AAAAASUVORK5CYII=", "base64") })
    await expect(page.locator(".desk_map_decoration")).toHaveCount(3)
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("jazu:map:v2:")).some(key => JSON.parse(localStorage.getItem(key)!).decorations.length === 3))).toBe(true)
    await page.reload(); await expect(page.locator(".desk_map_decoration")).toHaveCount(3); await expect(page.getByRole("textbox", { name: "Map annotation", exact: true })).toHaveValue("Office network")
    await page.screenshot({ path: ".cache/map-network-workspace.png" })
})

test("Windows ports create real clone flows while Options offers no map", async ({ page }) => {
    await page.goto("/desk"); await page.locator('.desk_wbox input[type="file"]').first().setInputFiles({ name: "source.txt", mimeType: "text/plain", buffer: Buffer.from("Source bytes") })
    await page.keyboard.press("Control+Enter"); await select_menu(page, "desk:windows"); await map_on(page)
    const source = page.locator('[data-map-id="window:1"] [data-map-port="out"]'), target = page.locator('[data-map-id="window:2"] [data-map-port="in"]')
    const a = (await source.boundingBox())!, b = (await target.boundingBox())!
    await page.mouse.move(a.x + 5, a.y + 5); await page.mouse.down(); await page.mouse.move(b.x + 5, b.y + 5, { steps: 8 }); await page.mouse.up()
    await expect(page.locator('path[data-map-edge="window:1→window:2"]')).toHaveCount(1)
    await page.locator('[data-map-id="window:2"] a').click(); await expect(page.locator("#desk_win_2 .desk_wbox_body_text_input")).toHaveValue("Source bytes")
    await select_menu(page, "desk:conversion"); await expect(page.locator(".desk_side_mode")).toBeDisabled()
})

test("saved Desktops open as folders in the Windows board", async ({ page }) => {
    await page.goto("/desk"); await page.locator('.desk_wbox input[type="file"]').first().setInputFiles({ name: "kept.txt", mimeType: "text/plain", buffer: Buffer.from("Kept bytes") })
    await select_menu(page, "desk:windows")
    await page.locator('[data-options-for="desk:windows"]').getByRole("button", { name: "Desktop", exact: true }).click()
    const rename = page.getByRole("textbox", { name: "Rename desktop", exact: true }); await rename.fill("Work board"); await rename.press("Enter")
    const group = page.locator(".desktop_group").filter({ hasText: "Work board" })
    await page.locator('.desk_windows_menu [data-window-id="1"] > details > summary').dragTo(group.locator(":scope > details > summary"))
    await map_on(page)
    const folder = page.locator('[data-map-node-kind="desktop"]'); await expect(folder).toContainText("Work board"); await expect(page.locator('[data-map-id^="window:"]')).toHaveCount(0)
    await folder.locator("a").click(); await expect(page.locator('[data-map-id^="window:"]')).toHaveCount(1); await expect(page.locator(".desk_map_breadcrumbs")).toContainText("Work board")
    await page.locator(".desk_map_breadcrumbs").getByRole("button", { name: "Desktops", exact: true }).click(); await expect(folder).toBeVisible()
})

test("shared board documents use their writable filesystem instead of a private layout cache", async ({ page }) => {
    await page.route(/\/desk\/?$/, async route => {
        const response = await route.fetch(), { document } = parseHTML(await response.text()), map = document.querySelector(".desk_map")!
        map.removeAttribute("data-map-auto"); map.setAttribute("data-map-kind", "overview"); map.setAttribute("data-map-storage", "/home/user/shared-board.json")
        const item = document.createElement("li"); item.setAttribute("data-map-node", "objective"); item.innerHTML = '<span class="desk_map_label">Project objective</span>'; map.append(item)
        await route.fulfill({ response, body: document.toString() })
    })
    await page.goto("/desk"); await select_menu(page, "file:///"); await map_on(page); await expect(page.locator('[data-map-id="objective"]')).toBeVisible()
    await draw_rectangle(page)
    await expect.poll(() => page.evaluate(async () => { try { return JSON.parse(await (await (await navigator.storage.getDirectory()).getFileHandle("shared-board.json")).getFile().then(file => file.text())).decorations.length } catch (error) { if (error instanceof SyntaxError || (error as DOMException).name === "NotFoundError") return 0; throw error } })).toBe(1)
    expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("jazu:map:v2:")).length)).toBe(0)
    await page.reload(); await select_menu(page, "file:///"); await map_on(page); await expect(page.locator(".desk_map_decoration")).toHaveCount(1)
})

test("process ports forward live stdout into stdin", async ({ page }) => {
    test.setTimeout(120000)
    await page.goto("/desk")
    const first = page.locator(".desk_wbox").first(), path = first.locator(".desk_wbox_head_path"); await path.fill("pid:"); await path.press("Enter"); await expect(first.locator(".xterm-screen")).toBeVisible({ timeout: 45000 })
    await first.locator(".xterm-helper-textarea").focus(); await page.keyboard.type("cat"); await page.keyboard.press("Enter")
    await page.keyboard.press("Control+Enter")
    const second = page.locator(".desk_wbox").nth(1); await second.locator(".desk_wbox_head_path").fill("pid:"); await second.locator(".desk_wbox_head_path").press("Enter"); await expect(second.locator(".xterm-screen")).toBeVisible({ timeout: 45000 })
    await second.locator(".xterm-helper-textarea").focus(); await page.keyboard.type("cat"); await page.keyboard.press("Enter")
    await select_menu(page, "desk:windows"); await map_on(page)
    const cats = page.locator('[data-map-id^="pid:"]').filter({ has: page.locator(".desk_map_node_name", { hasText: /^cat$/ }) }); await expect(cats).toHaveCount(2)
    const producer_root = await first.locator(".desk_wbox_head_path").inputValue(), consumer_root = await second.locator(".desk_wbox_head_path").inputValue()
    const producer_edge = await page.locator(`path[data-map-edge^="${producer_root}→pid:"]`).first().getAttribute("data-map-edge"), consumer_edge = await page.locator(`path[data-map-edge^="${consumer_root}→pid:"]`).first().getAttribute("data-map-edge")
    const out = (await page.locator(`[data-map-id="${producer_edge!.split("→")[1]}"] [data-map-port="out"]`).boundingBox())!, input = (await page.locator(`[data-map-id="${consumer_edge!.split("→")[1]}"] [data-map-port="in"]`).boundingBox())!
    await page.mouse.move(out.x + 5, out.y + 5); await page.mouse.down(); await page.mouse.move(input.x + 5, input.y + 5, { steps: 8 }); await page.mouse.up()
    await expect(page.locator(".desk_map_edges")).toContainText("stdout → stdin")
    await page.locator(".desk_side_mode").click(); await first.locator(".xterm-helper-textarea").focus(); await page.keyboard.type("map pipe check"); await page.keyboard.press("Enter")
    await expect(second.locator(".xterm-rows")).toContainText("map pipe check")
    await page.keyboard.press("Control+c")
    await expect.poll(() => second.locator(".xterm-rows").innerText()).toMatch(/\$\s*$/)
    await second.locator(".xterm-helper-textarea").focus(); await page.keyboard.type("printf '\\160\\151\\160\\145\\040\\146\\151\\156\\151\\163\\150\\145\\144\\n'"); await page.keyboard.press("Enter")
    await expect(second.locator(".xterm-rows")).toContainText("pipe finished")
})

test("People keeps relationship placement read-only on three-by-one cells", async ({ page }) => {
    await fixture(page, false, "people"); await page.locator("#head_menu > summary").click(); await page.getByText("Manual", { exact: true }).click(); await map_on(page)
    const card = page.locator('[data-map-id="authored"]'); await expect(card).toHaveCSS("width", "120px"); await expect(card).toHaveCSS("height", "40px")
    const before = await card.evaluate(node => node.style.left), box = (await card.boundingBox())!
    await page.mouse.move(box.x + 60, box.y + 12); await page.mouse.down(); await page.mouse.move(box.x + 140, box.y + 92); await page.mouse.up(); await expect(card).toHaveCSS("left", before)
    await expect(page.locator('.desk_map_tools [data-map-action="rectangle"]')).toBeHidden(); await expect(page.locator(".desk_map_resize, .desk_map_port")).toHaveCount(0)
})
