import { readFile } from "node:fs/promises"
/** End-to-end menu head geometry, manual/automatic maps, tab changes and window restoration. */
import { test, expect, type Page } from "./desk_fixture.ts"
import { parseHTML } from "linkedom"
test.use({ serviceWorkers: "block" })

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
    await edit_on(page)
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
    await page.reload(); await edit_on(page)
    await expect(page.locator(".desk_map_view")).toHaveCount(1)
    await expect(page.locator("#desk")).toHaveAttribute("data-display-mode", "map")
})

test("portrait map supports pointer panning and window creation returns to window mode", async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 900 })
    await fixture(page, true)
    const surface = page.locator(".desk_map_surface"), canvas = page.locator(".desk_map_canvas")
    await edit_on(page)
    await page.screenshot({path:".cache/map-portrait.png"})
    const tools = (await page.locator(".desk_map_tools").boundingBox())!, footer = (await page.locator(".site_foot").boundingBox())!
    expect(tools.y + tools.height).toBeLessThanOrEqual(footer.y)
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
    await edit_on(page)
    const card = page.locator('[data-map-id="authored"]')
    const rect = (await card.boundingBox())!
    await page.mouse.move(rect.x + 60, rect.y + 12); await page.mouse.down()
    await page.mouse.move(rect.x + 110, rect.y + 42); await page.mouse.up()
    await expect(card).toHaveCSS("left", "80px")
    await expect(card).toHaveCSS("top", "80px")
    await card.locator("a").focus()
    await page.keyboard.press("Shift+ArrowRight")
    await expect(card).toHaveCSS("left", "120px")
    await page.reload(); await edit_on(page)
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
async function edit_on(page: Page): Promise<void> { if (await page.locator(".desk_map_view").isVisible() && !await page.locator(".desk_map_view").evaluate(node => node.hasAttribute("data-map-editing"))) { const button = page.getByRole("button", { name: "Edit map", exact: true }); await expect(button).toBeEnabled(); await button.click() } }
async function map_on(page: Page): Promise<void> { if (await page.locator("#desk").getAttribute("data-display-mode") !== "map") await page.locator(".desk_side_mode").click(); await edit_on(page) }

test("map previews render animated SVGs as images and large videos paused with controls", async ({ page }) => {
    await page.goto("/desk")
    await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory()
        const write = async (name: string, bytes: Blob | string) => { const file = await root.getFileHandle(name, { create: true }), writer = await file.createWritable(); await writer.write(bytes); await writer.close() }
        await write("Animated preview.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="red"><animate attributeName="fill" values="red;blue;red" dur="1s" repeatCount="indefinite"/></rect><script>parent.svg_preview_executed=true</script></svg>')
        const canvas = document.createElement("canvas"); canvas.width = 120; canvas.height = 80
        const context = canvas.getContext("2d")!; context.fillStyle = "blue"; context.fillRect(0, 0, 120, 80)
        const stream = canvas.captureStream(5), recorder = new MediaRecorder(stream, { mimeType: "video/webm" }), chunks: Blob[] = []
        recorder.ondataavailable = event => chunks.push(event.data)
        const stopped = new Promise<void>(done => { recorder.onstop = () => done() })
        recorder.start(); await new Promise(done => setTimeout(done, 400)); recorder.stop(); await stopped
        stream.getTracks().forEach(track => track.stop())
        await write("Large preview.webm", new Blob([...chunks, new Uint8Array(21e6)], { type: "video/webm" }))
    })
    await select_menu(page, "file:///"); await map_on(page)
    for (const name of ["Animated preview.svg", "Large preview.webm"]) {
        const card = page.locator(`[data-map-id="file:/home/user/${name}"]`), resize = card.locator(".desk_map_resize")
        const at = (await resize.boundingBox())!
        await page.mouse.move(at.x + 8, at.y + 8); await page.mouse.down(); await page.mouse.move(at.x + 168, at.y + 128); await page.mouse.up()
        await expect(card.locator(".desk_map_preview")).toHaveCount(0)
        await card.locator(".desk_map_preview_toggle").click()
    }
    const image = page.locator('img.desk_map_preview'), video = page.locator('video.desk_map_preview')
    await expect(image).toBeVisible(); await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(120)
    expect(await page.evaluate(() => (window as any).svg_preview_executed)).toBeUndefined()
    await expect(video).toBeVisible()
    expect(await video.evaluate((node: HTMLVideoElement) => ({ controls: node.controls, paused: node.paused, autoplay: node.autoplay, inline: node.playsInline }))).toEqual({ controls: true, paused: true, autoplay: false, inline: true })
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.videoWidth)).toBe(120)
    await page.screenshot({ path: ".cache/refactor-map-media.png" })
})

test("privacy uses readable hero bodies and the init theme stays hidden", async ({ page }) => {
    for (const path of ["/privacy", "/ja/privacy"]) {
        await page.goto(path)
        await expect(page.locator(".landing_body p").first()).toBeVisible()
        expect(await page.locator(".landing_body p").count()).toBeGreaterThan(8)
        await expect(page.locator(".desk")).toHaveCount(0)
        await expect(page.locator('input.theme_radio[value="init"]')).toHaveCount(0)
        expect(await page.locator('input.theme_radio[type="radio"]').count()).toBeGreaterThan(1)
        await page.screenshot({ path: `.cache/refactor-privacy-${path.startsWith("/ja") ? "ja" : "en"}.png` })
    }
})

async function draw_rectangle(page: Page): Promise<void> {
    await page.locator('[data-map-action="rectangle"]').click()
    const rect = (await page.locator(".desk_map_surface").boundingBox())!
    await page.mouse.move(rect.x + 100, rect.y + rect.height - 220); await page.mouse.down(); await page.mouse.move(rect.x + 300, rect.y + rect.height - 140, { steps: 5 }); await page.mouse.up(); await page.keyboard.press("Escape")
}

test("Files root groups are editable and mouse rectangles use dragged bounds and persistent paint", async ({ page }) => {
    await page.goto("/desk"); await select_menu(page, "file:///"); await map_on(page)
    await page.locator(".desk_map_breadcrumbs").getByRole("button", { name: "/", exact: true }).click()
    await expect(page.locator(".desk_map_group_title")).toHaveText(["User data - Stored by user", "Configurations", "System - Dynamic", "Environment - Prebuilt", "Mounted Media"])
    await expect(page.locator('[data-map-id="file:/net"]')).toHaveCount(0)
    await expect(page.locator('[data-map-id="file:/home"] > .desk_map_node_head > .desk_map_icon')).not.toHaveText("")
    await page.locator('[data-map-action="rectangle"]').click(); await expect(page.locator(".desk_map_decoration_rectangle")).toHaveCount(5)
    await page.keyboard.press("Escape")
    await draw_rectangle(page)
    const box = page.locator(".desk_map_decoration_rectangle[data-selected]")
    expect(await box.evaluate(element => parseFloat((element as HTMLElement).style.width) % 40)).toBe(0); expect(await box.evaluate(element => parseFloat((element as HTMLElement).style.height) % 40)).toBe(0)
    await expect.poll(() => box.evaluate(element => getComputedStyle(element, "::after").borderTopColor)).toBe("rgb(11, 42, 66)")
    await page.getByRole("combobox", { name: "Fill", exact: true }).selectOption("custom"); await page.getByLabel("Fill color", { exact: true }).fill("#aa2244"); await page.getByLabel("Fill color", { exact: true }).dispatchEvent("input")
    await expect(box).toHaveCSS("background-color", "rgb(170, 34, 68)")
    await page.getByRole("combobox", { name: "Border", exact: true }).selectOption("none"); await expect.poll(() => box.evaluate(element => getComputedStyle(element, "::after").borderTopColor)).toBe("rgba(0, 0, 0, 0)")
    await page.getByRole("combobox", { name: "Border", exact: true }).selectOption("custom")
    await page.getByLabel("Border color", { exact: true }).fill("#2244aa"); await page.getByLabel("Border color", { exact: true }).dispatchEvent("input"); await expect.poll(() => box.evaluate(element => getComputedStyle(element, "::after").borderTopColor)).toBe("rgb(34, 68, 170)")
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("jazu:map:v2:")).some(key => JSON.parse(localStorage.getItem(key)!).decorations.some((item: any) => item.border === "#2244aa" && item.background === "#aa2244")))).toBe(true)
    const id = await box.getAttribute("data-map-decoration")
    await page.screenshot({ path: ".cache/map-root-groups.png" })
    await page.reload(); await edit_on(page); await select_menu(page, "file:///"); await map_on(page); await page.locator(".desk_map_breadcrumbs").getByRole("button", { name: "/", exact: true }).click()
    await expect(page.locator(".desk_map_group_title")).toHaveCount(5); await expect(page.locator(`[data-map-decoration="${id}"]`)).toHaveCSS("background-color", "rgb(170, 34, 68)"); await expect.poll(() => page.locator(`[data-map-decoration="${id}"]`).evaluate(element => getComputedStyle(element, "::after").borderTopColor)).toBe("rgb(34, 68, 170)")
})

test("drawing tools remain armed for mouse and keyboard placement", async ({ page }) => {
    await page.goto("/desk/network"); await edit_on(page); await expect(page.locator(".desk_map_node").first()).toBeVisible()
    const button = page.locator('[data-map-action="rectangle"]'), surface = page.locator(".desk_map_surface")
    await button.dispatchEvent("click", { detail: 1 }); await expect(page.locator(".desk_map_decoration_rectangle")).toHaveCount(0)
    await expect(button).toHaveAttribute("aria-pressed", "true")
    await surface.click({ position: { x: 700, y: 400 } }); await expect(page.locator(".desk_map_decoration_rectangle")).toHaveCount(1)
    await expect(button).toHaveAttribute("aria-pressed", "true")
    await surface.click({ position: { x: 800, y: 500 } }); await expect(page.locator(".desk_map_decoration_rectangle")).toHaveCount(2)
    await page.keyboard.press("Escape"); await button.focus(); await button.press("Enter")
    await expect(button).toHaveAttribute("aria-pressed", "true"); await expect(page.locator(".desk_map_decoration_rectangle")).toHaveCount(2)
    await page.emulateMedia({ colorScheme: "dark" }); await expect.poll(() => page.locator(".desk_map_decoration_rectangle").last().evaluate(element => getComputedStyle(element, "::after").borderTopColor)).toBe("rgb(230, 250, 255)")
    await page.keyboard.press("Escape"); await expect(button).toHaveAttribute("aria-pressed", "false")
})

test("Files previews are opt-in and embedded directories open around their clicked position", async ({ page }) => {
    await page.goto("/desk")
    await page.evaluate(async () => { const root = await navigator.storage.getDirectory(), folder = await root.getDirectoryHandle("Preview folder", { create: true }), child = await folder.getDirectoryHandle("Child", { create: true }); for (const [dir, name, data] of [[folder, "code.js", "const preview = true;"], [child, "note.txt", "Nested desktop"]] as const) { const writer = await (await dir.getFileHandle(name, { create: true })).createWritable(); await writer.write(data); await writer.close() }; const writer = await (await folder.getFileHandle(".jazu-desktop.json", { create: true })).createWritable(); await writer.write(JSON.stringify({ version: 1, positions: {}, routes: {}, decorations: [{ id: "photo", x: 280, y: 80, width: 80, height: 80, kind: "image", text: "Reference", color: "#123456", image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9v8AAAAASUVORK5CYII=" }] })); await writer.close() })
    await select_menu(page, "file:///"); await map_on(page)
    const folder = page.locator('[data-map-id="file:/home/user/Preview folder"]')
    await expect(folder.locator(".desk_map_subdesk")).toHaveCount(0)
    const handle = (await folder.locator(".desk_map_resize").boundingBox())!; await page.mouse.move(handle.x + 8, handle.y + 8); await page.mouse.down(); await page.mouse.move(handle.x + 208, handle.y + 208); await page.mouse.up()
    await folder.locator(".desk_map_preview_toggle").click(); await expect(folder.locator(".desk_map_subdesk_node")).toHaveCount(2); await expect(folder.locator(".desk_map_decoration_image img")).toBeVisible()
    // View must survive both resize and pointer movement, including directory navigation.
    const resize = (await folder.locator(".desk_map_resize").boundingBox())!
    await page.mouse.move(resize.x + 8, resize.y + 8); await page.mouse.down(); await page.mouse.move(resize.x + 88, resize.y + 88); await page.mouse.up()
    await expect(folder.locator(".desk_map_preview_toggle")).toHaveAttribute("aria-pressed", "true")
    const head = (await folder.locator(":scope > .desk_map_node_head").boundingBox())!
    await page.mouse.move(head.x + 8, head.y + 10); await page.mouse.down(); await page.mouse.move(head.x + 48, head.y + 50); await page.mouse.up()
    await expect(folder.locator(".desk_map_preview_toggle")).toHaveAttribute("aria-pressed", "true")
    await expect(folder).toHaveCSS("background-color", "rgba(0, 0, 0, 0)")
    expect(await folder.evaluate(node => getComputedStyle(node, "::after").borderTopStyle)).toBe("solid")
    await expect(folder.locator(".desk_map_subdesk")).toHaveCSS("background-image", "none")
    await expect(folder.locator(".desk_map_subdesk_world")).toHaveCSS("transform", "none")
    await expect(folder.locator(":scope > .desk_map_subdesk")).toHaveCSS("opacity", "1")
    const alignment = await folder.locator("[data-map-open-path]").evaluateAll(tiles => tiles.map(tile => ({ x: parseFloat((tile as HTMLElement).style.left), y: parseFloat((tile as HTMLElement).style.top) })))
    expect(alignment.every(at => at.x % 40 === 0 && at.y % 40 === 0)).toBe(true)
    await expect(page.locator(".desk_map_surface")).not.toHaveCSS("mask-image", "none")
    await expect(page.locator(".desk_map_tools")).toHaveCSS("mask-image", "none")
    await expect(page.locator(".desk_map_breadcrumbs")).toHaveCSS("mask-image", "none")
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
    await page.goto("/desk/network"); await edit_on(page); await select_menu(page, "desk:computes")
    const router = page.locator('[data-router-id="router-1"]'); await router.locator(":scope > details > summary").click()
    await expect(router.getByLabel("Router name", { exact: true })).toHaveCount(0); await expect(router.getByRole("button", { name: "Apply router" })).toHaveCount(0)
    await router.getByLabel("Internet", { exact: true }).uncheck(); await expect(router).toContainText("Internet: disabled")
    await router.getByLabel("Gateway", { exact: true }).fill("192.168.5.1"); await router.getByLabel("Gateway", { exact: true }).press("Tab")
    await expect(router).toContainText("Gateway: 192.168.5.1")
    const computer = page.locator('[data-compute-id="vfs"]'); await computer.locator(":scope > details > summary").click()
    await expect(computer.getByRole("combobox")).toHaveCount(0); await expect(computer.getByRole("button", { name: "Connect", exact: true })).toHaveCount(0)
    const ip = computer.getByLabel("IP address", { exact: true }); await ip.fill("192.168.5.8"); await ip.press("Tab"); await expect(computer).toContainText("192.168.5.8")
    expect((await computer.locator(".desk_outlined_field").boundingBox())!.height).toBeLessThan(40)
    await page.reload(); await edit_on(page); await select_menu(page, "desk:computes"); await router.locator(":scope > details > summary").click(); await expect(router.getByLabel("Internet", { exact: true })).not.toBeChecked()
})

test("Files is a resizable directory desktop with previews, breadcrumbs and per-folder layout files", async ({ page }) => {
    await page.goto("/desk")
    await page.evaluate(async () => { const root = await navigator.storage.getDirectory(), folder = await root.getDirectoryHandle("Map folder", { create: true }); for (const [directory, name, value] of [[root, "note #1.txt", "Home note"], [folder, "nested.txt", "Nested note"]] as const) { const writer = await (await directory.getFileHandle(name, { create: true })).createWritable(); await writer.write(value); await writer.close() }; const writer = await (await root.getFileHandle("pixel.png", { create: true })).createWritable(); await writer.write(Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9v8AAAAASUVORK5CYII="), c => c.charCodeAt(0))); await writer.close() })
    await select_menu(page, "file:///"); await map_on(page)
    const note = page.locator('[data-map-id="file:/home/user/note #1.txt"]'), folder = page.locator('[data-map-id="file:/home/user/Map folder"]')
    await expect(note).toBeVisible(); await expect(note).toHaveCSS("width", "160px"); await expect(note).toHaveCSS("height", "40px")
    await expect(page.locator('[data-map-id="file:/home/user/Map folder/nested.txt"]')).toHaveCount(0)
    await expect(page.locator('[data-map-id="file:/home/user/pixel.png"] .desk_map_preview')).toHaveCount(0)
    await page.locator('[data-map-id="file:/home/user/pixel.png"] .desk_map_preview_toggle').click()
    await expect(page.locator('[data-map-id="file:/home/user/pixel.png"] .desk_map_preview')).toBeVisible()
    await expect(page.locator('[data-map-id="file:/home/user/pixel.png"]')).toHaveCSS("height", "120px")
    await expect(page.locator(".desk_map_port")).toHaveCount(0)
    const before = (await note.boundingBox())!; await page.mouse.move(before.x + 80, before.y + 15); await page.mouse.down(); await page.mouse.move(before.x + 165, before.y + 97); await page.mouse.up()
    const left = await note.evaluate(node => node.style.left), top = await note.evaluate(node => node.style.top)
    expect(parseFloat(left) % 40).toBe(0); expect(parseFloat(top) % 40).toBe(0)
    const handle = (await note.locator(".desk_map_resize").boundingBox())!; await page.mouse.move(handle.x + 8, handle.y + 8); await page.mouse.down(); await page.mouse.move(handle.x - 112, handle.y + 8); await page.mouse.up(); await expect(note).toHaveCSS("width", "40px")
    await expect.poll(() => page.evaluate(async () => JSON.parse(await (await (await navigator.storage.getDirectory()).getFileHandle(".jazu-desktop.json")).getFile().then(file => file.text())).positions["file:./note #1.txt"]?.width)).toBe(40)
    await folder.locator("a").click(); await expect(page.locator('[data-map-id="file:/home/user/Map folder/nested.txt"]')).toBeVisible(); await expect(note).toHaveCount(0)
    await page.locator(".desk_map_breadcrumbs").getByRole("button", { name: "user/", exact: true }).click(); await expect(note).toHaveCSS("left", left); await expect(note).toHaveCSS("top", top); await expect(note).toHaveCSS("width", "40px")
    await note.focus(); await page.keyboard.press("Enter"); await expect(page.locator(".desk_wbox_body_text_input")).toHaveValue("Home note"); await map_on(page)
    await page.locator(".desk_map_breadcrumbs").getByRole("button", { name: "/", exact: true }).click(); await expect(page.locator('[data-map-id="file:/srv"]')).toBeVisible()
})

test("grid ports reconnect computers and connector segments retain user-defined elbows", async ({ page }) => {
    await page.goto("/desk/network"); await edit_on(page); await select_menu(page, "desk:computes")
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
    await page.reload(); await edit_on(page); await expect(edge).toHaveAttribute("d", edited!)
})

test("map decorations persist image, rectangle and editable text independently of resources", async ({ page }) => {
    await page.goto("/desk/network"); await edit_on(page); await expect(page.locator(".desk_map_node").first()).toBeVisible()
    await draw_rectangle(page); await page.locator('[data-map-action="text"]').click(); await page.locator(".desk_map_surface").click({ position: { x: 700, y: 450 } }); await page.keyboard.press("Escape")
    await page.getByRole("textbox", { name: "Map annotation", exact: true }).fill("Office network")
    await page.getByRole("textbox", { name: "Map annotation", exact: true }).press("Tab")
    const chooser = page.waitForEvent("filechooser"); await page.getByRole("button", { name: "Upload image", exact: true }).click()
    await (await chooser).setFiles({ name: "pixel.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9v8AAAAASUVORK5CYII=", "base64") })
    await expect(page.locator('[data-map-action="image"]')).toHaveAttribute("aria-busy", "false")
    await page.locator(".desk_map_surface").click({ position: { x: 600, y: 500 } }); await page.keyboard.press("Escape")
    await expect(page.locator(".desk_map_decoration")).toHaveCount(3)
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("jazu:map:v2:")).some(key => JSON.parse(localStorage.getItem(key)!).decorations.length === 3))).toBe(true)
    await page.reload(); await edit_on(page); await expect(page.locator(".desk_map_decoration")).toHaveCount(3); await expect(page.getByRole("textbox", { name: "Map annotation", exact: true })).toHaveText("Office network")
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
    await page.reload(); await edit_on(page); await select_menu(page, "file:///"); await map_on(page); await expect(page.locator(".desk_map_decoration")).toHaveCount(1)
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

test("People keeps relationship placement read-only on four-by-one cells", async ({ page }) => {
    await fixture(page, false, "people"); await page.locator("#head_menu > summary").click(); await page.getByText("Manual", { exact: true }).click(); await map_on(page)
    const card = page.locator('[data-map-id="authored"]'); await expect(card).toHaveCSS("width", "160px"); await expect(card).toHaveCSS("height", "40px")
    const before = await card.evaluate(node => node.style.left), box = (await card.boundingBox())!
    await page.mouse.move(box.x + 60, box.y + 12); await page.mouse.down(); await page.mouse.move(box.x + 140, box.y + 92); await page.mouse.up(); await expect(card).toHaveCSS("left", before)
    await expect(page.locator('.desk_map_tools [data-map-action="rectangle"]')).toBeHidden(); await expect(page.locator('[data-map-action="elbow"]')).toBeHidden(); await expect(page.locator(".desk_map_resize, .desk_map_port")).toHaveCount(0)
})

test("customizable maps draw, edit and persist elbow design connectors", async ({ page }) => {
    await page.goto("/desk/network"); await edit_on(page); await expect(page.locator(".desk_map_node").first()).toBeVisible()
    const tool = page.getByRole("button", { name: "Draw elbow connector", exact: true })
    await tool.click(); await expect(tool).toHaveAttribute("aria-pressed", "true")
    const surface = (await page.locator(".desk_map_surface").boundingBox())!
    const x = surface.x + surface.width * .55, y = surface.y + surface.height * .4
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 200, y + 120)
    await expect(page.locator(".desk_map_draft .desk_map_elbow")).toHaveCount(1)
    await page.mouse.up(); await expect(tool).toHaveAttribute("aria-pressed", "true"); await page.keyboard.press("Escape")
    const arrow = page.locator(".desk_map_decoration_elbow").first()
    await expect(arrow).toHaveCSS("width", "200px"); await expect(arrow).toHaveCSS("height", "120px")
    const id = await arrow.getAttribute("data-map-decoration")
    await expect(arrow.locator(".desk_map_elbow")).toHaveCSS("color", "rgb(11, 42, 66)")
    await page.emulateMedia({ colorScheme: "dark" }); await expect(arrow.locator(".desk_map_elbow")).toHaveCSS("color", "rgb(230, 250, 255)")
    await page.emulateMedia({ colorScheme: "light" })
    await page.getByRole("combobox", { name: "Color", exact: true }).selectOption("custom"); await page.getByLabel("Color (Custom)", { exact: true }).fill("#aa2244")
    await expect(arrow.locator(".desk_map_resize")).toHaveCount(0)
    await expect(arrow).toHaveCSS("outline-style", "none")
    const line = arrow.locator(".desk_map_elbow_line"), original = await line.getAttribute("d")
    const worldPoints = () => line.evaluate(path => {
        const values = path.getAttribute("d")!.match(/-?\d+/g)!.map(Number), card = path.closest<HTMLElement>("[data-map-decoration]")!
        return Array.from({ length: values.length / 2 }, (_, i) => ({ x: values[i * 2] + parseFloat(card.style.left), y: values[i * 2 + 1] + parseFloat(card.style.top) }))
    })
    const initial = await worldPoints(), segment = arrow.locator('[data-map-elbow-segment="1"]')
    const middle = await segment.evaluate((path: SVGPathElement) => { const p = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM()!); return { x: p.x, y: p.y } })
    await page.mouse.move(middle.x, middle.y); await page.mouse.down(); await page.mouse.move(middle.x + 23, middle.y + 7); await page.mouse.up()
    await expect(line).not.toHaveAttribute("d", original!)
    const routed = await worldPoints()
    expect(routed[0]).toEqual(initial[0]); expect(routed.at(-1)).toEqual(initial.at(-1))
    expect(routed[1].x - initial[1].x).toBe(20)
    const moveEnd = async (which: string, dx: number, dy: number) => { const at = (await arrow.locator(`[data-map-elbow-endpoint="${which}"]`).boundingBox())!; await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2); await page.mouse.down(); await page.mouse.move(at.x + at.width / 2 + dx, at.y + at.height / 2 + dy); await page.mouse.up() }
    await moveEnd("start", -23, 17)
    const startMoved = await worldPoints()
    expect(startMoved[0]).toEqual({ x: initial[0].x - 20, y: initial[0].y + 20 }); expect(startMoved.at(-1)).toEqual(initial.at(-1))
    await moveEnd("end", 17, -43)
    const endMoved = await worldPoints()
    expect(endMoved[0]).toEqual(startMoved[0]); expect(endMoved.at(-1)).toEqual({ x: initial.at(-1)!.x + 20, y: initial.at(-1)!.y - 40 })
    await arrow.locator('[data-map-elbow-endpoint="start"]').focus(); await page.keyboard.press("ArrowLeft")
    const finalPoints = await worldPoints()
    expect(finalPoints[0].x).toBe(startMoved[0].x - 20)
    expect(finalPoints.every(p => p.x % 20 === 0 && p.y % 20 === 0)).toBe(true)
    const left = await arrow.evaluate(node => (node as HTMLElement).style.left), edited = await line.getAttribute("d")
    const endpoint = arrow.locator('[data-map-elbow-endpoint="start"]')
    await page.mouse.move(1200, 800); await page.locator(".desk_map_surface").focus(); await expect(endpoint).toHaveCSS("opacity", "0")
    await endpoint.hover(); await expect(endpoint).toHaveCSS("opacity", "1")
    await endpoint.click(); await expect(arrow.locator('[data-map-marker-position="start"]')).toHaveAttribute("data-map-marker-type", "arrow")
    await endpoint.click(); await expect(arrow.locator('[data-map-marker-position="start"]')).toHaveAttribute("data-map-marker-type", "diamond")
    await endpoint.click(); await expect(arrow.locator('[data-map-marker-position="start"]')).toHaveCount(0)
    await arrow.locator('[data-map-elbow-endpoint="end"]').click(); await expect(arrow.locator('[data-map-marker-position="end"]')).toHaveAttribute("data-map-marker-type", "diamond")
    await page.reload(); await edit_on(page)
    const restored = page.locator(`[data-map-decoration="${id}"]`)
    await expect(restored).toHaveCSS("left", left)
    await expect(restored.locator('[data-map-marker-position="end"]')).toHaveAttribute("data-map-marker-type", "diamond")
    await expect(restored.locator(".desk_map_elbow path").first()).toHaveAttribute("d", edited!)
    await expect(restored.locator(".desk_map_elbow")).toHaveCSS("color", "rgb(170, 34, 68)")
    await page.screenshot({ path: ".cache/map-drawn-elbow.png" })
    await tool.click(); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 80, y + 80)
    await page.keyboard.press("Escape"); await page.mouse.up()
    await expect(page.locator(".desk_map_draft")).toHaveCount(0)
    await expect(page.locator(".desk_map_decoration_elbow")).toHaveCount(1)
    await expect(tool).toHaveAttribute("aria-pressed", "false")
    await tool.focus(); await tool.press("Enter"); await page.locator(".desk_map_surface").click({ position: { x: 700, y: 650 } }); await page.keyboard.press("Escape"); await expect(page.locator(".desk_map_decoration_elbow")).toHaveCount(2)
    await page.locator('[data-map-action="delete"]').click(); await expect(page.locator(".desk_map_decoration_elbow")).toHaveCount(1)
})

test("Files nodes fill collapsed bounds, tint body backgrounds and simplify only one-by-one cells", async ({ page }) => {
    await page.goto("/desk")
    await page.evaluate(async () => { const root = await navigator.storage.getDirectory(), file = await root.getFileHandle("Compact view.txt", { create: true }), writer = await file.createWritable(); await writer.write("Body content"); await writer.close() })
    await select_menu(page, "file:///"); await map_on(page)
    const node = page.locator('[data-map-id="file:/home/user/Compact view.txt"]'), head = node.locator(":scope > .desk_map_node_head"), resize = node.locator(".desk_map_resize")
    const dragResize = async (dx: number, dy: number) => { const at = (await resize.boundingBox())!; await page.mouse.move(at.x + 8, at.y + 8); await page.mouse.down(); await page.mouse.move(at.x + 8 + dx, at.y + 8 + dy); await page.mouse.up() }
    await expect(node).toHaveCSS("height", "40px"); await dragResize(120, 80)
    await expect(node).toHaveCSS("height", "120px"); await expect(head).toHaveCSS("height", "120px"); await expect(head).toHaveCSS("width", "280px")
    await node.locator(".desk_map_preview_toggle").click()
    await expect(node.locator("pre.desk_map_preview")).toHaveText("Body content")
    expect(await head.evaluate(element => getComputedStyle(element, "::before").opacity)).toBe("0.5"); await expect(head).toHaveCSS("border-top-left-radius", "0px"); await expect(head).toHaveCSS("border-top-right-radius", "0px")
    expect(await head.evaluate(element => parseFloat(getComputedStyle(element).borderBottomLeftRadius))).toBeGreaterThan(0)
    await expect(node.locator("pre.desk_map_preview")).toHaveCSS("border-bottom-left-radius", "0px")
    await expect(node.locator(".desk_map_preview")).toHaveCSS("opacity", "1")
    expect(await node.evaluate(element => getComputedStyle(element, "::before").opacity)).toBe("0.25")
    expect(await node.evaluate(element => getComputedStyle(element, "::before").backgroundColor)).toBe(await head.evaluate(element => getComputedStyle(element).backgroundColor)); await expect(head).toHaveCSS("height", "40px"); await expect(head).toHaveCSS("opacity", "1")
    await dragResize(-240, -80)
    await expect(node).toHaveCSS("width", "40px"); await expect(node).toHaveCSS("height", "40px"); await expect(node).toHaveAttribute("data-map-compact", "")
    await expect(head.locator(".desk_map_icon")).toBeVisible(); await expect(resize).toBeVisible()
    await expect(head.locator(".desk_map_icon")).toHaveCSS("font-size", "21px")
    await expect(head.locator(".desk_map_icon")).toHaveCSS("width", "27px")
    const compactBox = (await node.boundingBox())!, iconBox = (await head.locator(".desk_map_icon").boundingBox())!
    expect(iconBox.x + iconBox.width / 2).toBeCloseTo(compactBox.x + compactBox.width / 2, 0)
    expect(iconBox.y + iconBox.height / 2).toBeCloseTo(compactBox.y + compactBox.height / 2, 0)
    await page.screenshot({ path: ".cache/map-compact-centered-icon.png" })
    await expect(node.locator(".desk_map_node_name")).toBeHidden(); await expect(node.locator(".desk_map_preview_toggle")).toBeHidden(); await expect(node.locator(".desk_map_preview")).toBeHidden()
    // Growing only the height restores all controls and the retained View state.
    await dragResize(0, 80)
    await expect(node).not.toHaveAttribute("data-map-compact", "")
    await expect(node.locator(".desk_map_node_name")).toBeVisible(); await expect(node.locator(".desk_map_preview_toggle")).toBeVisible(); await expect(node.locator(".desk_map_preview")).toBeVisible()
    await node.locator(".desk_map_preview_toggle").click(); await expect(head).toHaveCSS("height", "120px")
    await page.screenshot({ path: ".cache/map-collapsed-head.png" })
})

test("rectangles resize only at their edges and node borders match", async ({ page }) => {
    await page.goto("/desk/network"); await edit_on(page); await expect(page.locator(".desk_map_node").first()).toBeVisible(); await draw_rectangle(page)
    const rectangle = page.locator(".desk_map_decoration_rectangle[data-selected]"), initial = await rectangle.evaluate(node => ({ left: (node as HTMLElement).style.left, top: (node as HTMLElement).style.top, width: (node as HTMLElement).style.width, height: (node as HTMLElement).style.height }))
    const box = (await rectangle.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 80); await page.mouse.up()
    expect(await rectangle.evaluate(node => ({ left: (node as HTMLElement).style.left, top: (node as HTMLElement).style.top, width: (node as HTMLElement).style.width, height: (node as HTMLElement).style.height }))).toEqual(initial)
    const east = (await rectangle.locator('[data-map-resize="e"]').boundingBox())!
    await page.mouse.move(east.x + east.width / 2, east.y + east.height / 2); await page.mouse.down(); await page.mouse.move(east.x + east.width / 2 + 80, east.y + east.height / 2); await page.mouse.up()
    await expect(rectangle).toHaveCSS("width", "280px"); await expect(rectangle).toHaveCSS("left", initial.left)
    const northwest = (await rectangle.locator('[data-map-resize="nw"]').boundingBox())!
    await page.mouse.move(northwest.x + 7, northwest.y + 7); await page.mouse.down(); await page.mouse.move(northwest.x - 33, northwest.y - 33); await page.mouse.up()
    await expect(rectangle).toHaveCSS("width", "320px"); await expect(rectangle).toHaveCSS("height", "120px")
    const expected = await rectangle.evaluate(element => { const css = getComputedStyle(element, "::after"); return [css.borderTopColor, css.borderTopWidth, css.borderTopStyle, css.borderTopLeftRadius] })
    expect(await page.locator(".desk_map_node").first().evaluate(element => { const css = getComputedStyle(element, "::after"); return [css.borderTopColor, css.borderTopWidth, css.borderTopStyle, css.borderTopLeftRadius] })).toEqual(expected)
})
test("text is placed by click or drag and its default color follows the theme", async ({ page }) => {
    await page.goto("/desk/network"); await edit_on(page); await expect(page.locator(".desk_map_node").first()).toBeVisible()
    const tool = page.locator('[data-map-action="text"]'), surface = page.locator(".desk_map_surface")
    await tool.click(); await expect(page.locator(".desk_map_decoration_text")).toHaveCount(0); await expect(tool).toHaveAttribute("aria-pressed", "true")
    const area = (await surface.boundingBox())!
    await page.mouse.move(area.x + 600, area.y + 400); await page.mouse.down(); await page.mouse.move(area.x + 760, area.y + 480); await page.mouse.up()
    const item = page.locator(".desk_map_decoration_text").first(), input = item.locator(".desk_map_text")
    await expect(item).toHaveCSS("width", "160px"); await expect(item).toHaveCSS("height", "80px"); await input.fill("Theme annotation")
    await expect(input).toHaveCSS("color", "rgb(11, 42, 66)")
    await page.emulateMedia({ colorScheme: "dark" }); await expect(input).toHaveCSS("color", "rgb(230, 250, 255)")
    await surface.click({ position: { x: 800, y: 550 } }); await expect(page.locator(".desk_map_decoration_text")).toHaveCount(2); await expect(tool).toHaveAttribute("aria-pressed", "true")
    await page.keyboard.press("Escape"); await expect(tool).toHaveAttribute("aria-pressed", "false")
    await page.reload(); await edit_on(page); await expect(page.getByRole("textbox", { name: "Map annotation", exact: true }).first()).toHaveText("Theme annotation")
    await expect(page.getByRole("textbox", { name: "Map annotation", exact: true }).first()).toHaveCSS("color", "rgb(230, 250, 255)")
})
test("new file nodes avoid occupied dimensions and icons open files and folders", async ({ page }) => {
    await page.goto("/desk")
    await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory(), folder = await root.getDirectoryHandle("Placement board", { create: true })
        for (const [name, data] of [["old.txt", "Existing file"], [".jazu-desktop.json", JSON.stringify({ version: 1, positions: { "file:./old.txt": { x: 40, y: 40, width: 120, height: 120 } }, routes: {}, decorations: [] })]]) { const writer = await (await folder.getFileHandle(name, { create: true })).createWritable(); await writer.write(data); await writer.close() }
    })
    const enter = async () => { await select_menu(page, "file:///"); await map_on(page); await page.locator('[data-map-id="file:/home/user/Placement board"] > .desk_map_node_head > .desk_map_icon').click() }
    await enter(); const old = page.locator('[data-map-id="file:/home/user/Placement board/old.txt"]'); await expect(old).toHaveCSS("height", "120px")
    await page.evaluate(async () => { const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("Placement board"), writer = await (await folder.getFileHandle("a-new.txt", { create: true })).createWritable(); await writer.write("New file"); await writer.close() })
    await page.reload(); await edit_on(page); await enter()
    const added = page.locator('[data-map-id="file:/home/user/Placement board/a-new.txt"]')
    await expect(added).toHaveCSS("left", "40px"); await expect(added).toHaveCSS("top", "160px"); await expect(old).toHaveCSS("left", "40px"); await expect(old).toHaveCSS("top", "40px")
    await added.locator(":scope > .desk_map_node_head > .desk_map_icon").click(); await expect(page.locator(".desk_wbox_body_text_input")).toHaveValue("New file")
})
test("folder viewports pan independently in cells and retain their offset", async ({ page }) => {
    await page.goto("/desk")
    await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory(), folder = await root.getDirectoryHandle("Pan folder", { create: true }), child = await folder.getDirectoryHandle("Child folder", { create: true })
        let writer = await (await child.getFileHandle("child.txt", { create: true })).createWritable(); await writer.write("Child"); await writer.close()
        writer = await (await folder.getFileHandle(".jazu-desktop.json", { create: true })).createWritable(); await writer.write(JSON.stringify({ version: 1, positions: { "file:./Child folder": { x: 40, y: 40, width: 240, height: 160, preview: true } }, routes: {}, decorations: [] })); await writer.close()
    })
    await select_menu(page, "file:///"); await map_on(page)
    const node = page.locator('[data-map-id="file:/home/user/Pan folder"]'), resize = (await node.locator(".desk_map_resize").boundingBox())!
    await page.mouse.move(resize.x + 8, resize.y + 8); await page.mouse.down(); await page.mouse.move(resize.x + 288, resize.y + 288); await page.mouse.up()
    await node.locator(".desk_map_preview_toggle").click()
    const left = await node.evaluate(element => (element as HTMLElement).style.left), top = await node.evaluate(element => (element as HTMLElement).style.top)
    const pane = node.locator(":scope > .desk_map_subdesk"), world = pane.locator(":scope > .desk_map_subdesk_world")
    await expect(pane).toBeVisible(); const area = (await pane.boundingBox())!
    await page.mouse.move(area.x + 250, area.y + 180); await page.mouse.down(); await page.mouse.move(area.x + 207, area.y + 223); await page.mouse.up()
    await expect(world).toHaveCSS("transform", "matrix(1, 0, 0, 1, -40, 40)"); await expect(node).toHaveCSS("left", left); await expect(node).toHaveCSS("top", top)
    await expect.poll(() => page.evaluate(async () => JSON.parse(await (await (await navigator.storage.getDirectory()).getFileHandle(".jazu-desktop.json")).getFile().then(file => file.text())).positions["file:./Pan folder"].viewport)).toEqual({ x: -40, y: 40 })
    const nested = node.locator('[data-map-open-path="/home/user/Pan folder/Child folder"] > .desk_map_subdesk'), nestedWorld = nested.locator(":scope > .desk_map_subdesk_world")
    await expect(nested).toBeVisible(); const inner = (await nested.boundingBox())!
    await page.mouse.move(inner.x + 180, inner.y + 60); await page.mouse.down(); await page.mouse.move(inner.x + 223, inner.y + 17); await page.mouse.up()
    await expect(nestedWorld).toHaveCSS("transform", "matrix(1, 0, 0, 1, 40, -40)"); await expect(world).toHaveCSS("transform", "matrix(1, 0, 0, 1, -40, 40)")
    await expect.poll(() => page.evaluate(async () => { const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("Pan folder"); return JSON.parse(await (await (await folder.getFileHandle(".jazu-desktop.json")).getFile()).text()).positions["file:./Child folder"]?.viewport })).toEqual({ x: 40, y: -40 })
    await page.reload(); await edit_on(page); await select_menu(page, "file:///"); await map_on(page); await expect(world).toHaveCSS("transform", "matrix(1, 0, 0, 1, -40, 40)")
    await expect(nestedWorld).toHaveCSS("transform", "matrix(1, 0, 0, 1, 40, -40)")
})

test.describe("touch map drawing", () => {
    test.use({ hasTouch: true })
    test("touch tools arm and place without an immediate object", async ({ page }) => {
        await page.goto("/desk/network"); await edit_on(page); await expect(page.locator(".desk_map_node").first()).toBeVisible()
        const tool = page.locator('[data-map-action="rectangle"]'), bounds = (await tool.boundingBox())!
        await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
        await expect(tool).toHaveAttribute("aria-pressed", "true"); await expect(page.locator(".desk_map_decoration_rectangle")).toHaveCount(0)
        const surface = (await page.locator(".desk_map_surface").boundingBox())!
        await page.touchscreen.tap(surface.x + 600, surface.y + 400); await expect(page.locator(".desk_map_decoration_rectangle")).toHaveCount(1); await expect(tool).toHaveAttribute("aria-pressed", "true")
    })
})

test("origin axes are stronger than grid lines and track pan and zoom", async ({ page }) => {
    await page.goto("/desk/network"); await edit_on(page); await expect(page.locator(".desk_map_node").first()).toBeVisible()
    const axes = page.locator(".desk_map_axes"), grid = page.locator(".desk_map_grid"), surface = page.locator(".desk_map_surface")
    expect(Number(await axes.evaluate(element => getComputedStyle(element).opacity))).toBeGreaterThan(Number(await grid.evaluate(element => getComputedStyle(element).opacity)))
    await surface.focus(); for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowLeft"); for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowUp")
    const positions = () => page.locator(".desk_map_canvas").evaluate(element => { const matrix = new DOMMatrix(getComputedStyle(element).transform); return { x: matrix.e, y: matrix.f } })
    let point = await positions()
    expect(await axes.evaluate(element => parseFloat(getComputedStyle(element, "::before").left))).toBeCloseTo(point.x, 2)
    expect(await axes.evaluate(element => parseFloat(getComputedStyle(element, "::after").top))).toBeCloseTo(point.y, 2)
    await page.locator('[data-map-action="in"]').click(); point = await positions()
    expect(await axes.evaluate(element => parseFloat(getComputedStyle(element, "::before").left))).toBeCloseTo(point.x, 2)
    expect(await axes.evaluate(element => parseFloat(getComputedStyle(element, "::after").top))).toBeCloseTo(point.y, 2)
    await page.screenshot({ path: ".cache/map-origin-axes.png" })
})

async function selection_fixture(page: Page, readonly = false): Promise<void> {
    await page.route(/\/desk\/?$/, async route => {
        const response = await route.fetch(), { document } = parseHTML(await response.text()), map = document.querySelector(".desk_map")!
        map.removeAttribute("data-map-auto"); map.setAttribute("data-map-kind", "overview"); map.setAttribute("data-map-storage", "/home/user/selection-board.json"); map.toggleAttribute("data-map-readonly", readonly); map.replaceChildren()
        for (const [id, name] of [["a", "Alpha"], ["b", "Beta"], ["c", "Outside"]]) {
            const node = document.createElement("li"), label = document.createElement("span"), link = document.createElement("a")
            node.dataset.mapNode = id; label.className = "desk_map_label"; link.href = "file:///home/user/a.txt"; link.textContent = name; label.append(link); node.append(label); map.append(node)
        }
        const edge = document.createElement("span"); edge.dataset.mapFrom = "a"; edge.dataset.mapTo = "b"; map.append(edge)
        await route.fulfill({ response, body: document.toString() })
    })
    await page.goto("/desk")
    await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory(), writer = await (await root.getFileHandle("selection-board.json", { create: true })).createWritable()
        await writer.write(JSON.stringify({ version: 1, positions: { a: { x: 80, y: 120, width: 120, height: 80, preview: true, viewport: { x: -40, y: 40 } }, b: { x: 400, y: 120, width: 120, height: 80 }, c: { x: 760, y: 120, width: 80, height: 80 } }, routes: { "a\u2192b": [{ x: 280, y: 160 }, { x: 280, y: 80 }, { x: 360, y: 80 }, { x: 360, y: 160 }] }, decorations: [
            { id: "box", kind: "rectangle", x: 80, y: 320, width: 160, height: 80, text: "Box", color: "#56b7c7", border: "primary" },
            { id: "image", kind: "image", x: 320, y: 320, width: 80, height: 80, text: "Image", color: "#123456", image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9v8AAAAASUVORK5CYII=" },
            { id: "note", kind: "text", x: 440, y: 320, width: 160, height: 80, text: "Group note", color: "primary" },
            { id: "wire", kind: "elbow", x: 640, y: 320, width: 160, height: 80, text: "", color: "primary" },
        ] })); await writer.close()
    })
    await page.reload(); await edit_on(page); await select_menu(page, "file:///"); await map_on(page); await expect(page.locator('[data-map-id="a"]')).toBeVisible()
}
async function world_screen(page: Page, point: { x: number, y: number }): Promise<{ x: number, y: number }> {
    return page.locator(".desk_map_canvas").evaluate((element, point) => { const surface = element.parentElement!.getBoundingClientRect(), matrix = new DOMMatrix(getComputedStyle(element).transform); return { x: surface.x + matrix.e + matrix.a * point.x, y: surface.y + matrix.f + matrix.d * point.y } }, point)
}
async function select_area(page: Page, from: { x: number, y: number }, to: { x: number, y: number }): Promise<void> {
    const start = await world_screen(page, from), end = await world_screen(page, to)
    await page.keyboard.down("Shift"); await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(end.x, end.y, { steps: 4 }); await page.mouse.up(); await page.keyboard.up("Shift")
}
test("Shift-drag selects intersecting mixed objects under pan/zoom and moves them together", async ({ page }) => {
    await selection_fixture(page)
    await page.locator('[data-map-action="in"]').click(); await page.locator(".desk_map_surface").focus()
    for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowLeft")
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowUp")
    await page.locator('[data-map-action="rectangle"]').click()
    // Start inside a text editor to verify that Shift-selection overrides normal text input.
    const start = await world_screen(page, { x: 460, y: 350 }), end = await world_screen(page, { x: 50, y: 105 })
    await page.keyboard.down("Shift"); await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(end.x, end.y, { steps: 4 })
    await expect(page.locator(".desk_map_marquee")).toBeVisible(); await expect(page.locator("[data-map-selected]")).toHaveCount(5)
    await page.screenshot({ path: ".cache/map-box-selection.png" })
    await page.mouse.up(); await page.keyboard.up("Shift")
    await expect(page.locator(".desk_map_marquee")).toHaveCount(0); await expect(page.locator(".desk_map_status")).toHaveText("Selected: 5")
    await expect(page.locator('[data-map-action="rectangle"]')).toHaveAttribute("aria-pressed", "false")
    const a = page.locator('[data-map-id="a"]'), at = (await a.locator(".desk_map_node_head").boundingBox())!
    await page.mouse.move(at.x + 12, at.y + 12); await page.mouse.down(); await page.mouse.move(at.x + 12 + 83 * 1.2, at.y + 12 + 43 * 1.2); await page.mouse.up()
    await expect(a).toHaveCSS("left", "160px"); await expect(a).toHaveCSS("top", "160px")
    await expect(page.locator('[data-map-id="b"]')).toHaveCSS("left", "480px")
    await expect(page.locator('[data-map-decoration="box"]')).toHaveCSS("left", "160px")
    await expect(page.locator('[data-map-decoration="image"]')).toHaveCSS("left", "400px")
    await expect(page.locator('[data-map-decoration="note"]')).toHaveCSS("left", "520px")
    await expect(page.locator('[data-map-decoration="wire"]')).toHaveCSS("left", "640px"); await expect(page.locator('[data-map-id="c"]')).toHaveCSS("left", "760px")
    await expect(page.locator("#desk")).toHaveAttribute("data-display-mode", "map")
    await page.screenshot({ path: ".cache/map-group-movement.png" })
    await expect.poll(() => page.evaluate(async () => { const file = await (await (await navigator.storage.getDirectory()).getFileHandle("selection-board.json")).getFile(); return JSON.parse(await file.text()).positions.a })).toEqual({ x: 160, y: 160, width: 120, height: 80, preview: true, viewport: { x: -40, y: 40 } })
    await page.reload(); await edit_on(page); await select_menu(page, "file:///"); await map_on(page); await expect(a).toHaveCSS("left", "160px"); await expect(page.locator("[data-map-selected]")).toHaveCount(0)
})
test("selected rectangles, images and elbow paths translate without resizing, and Escape cancels", async ({ page }) => {
    await selection_fixture(page)
    const edge = page.locator('[data-map-edge="a\u2192b"]'), wire = page.locator('[data-map-decoration="wire"]'), originalWire = await wire.locator(".desk_map_elbow_line").getAttribute("d"), originalEdge = (await edge.getAttribute("d"))!.match(/-?\d+/g)!.map(Number)
    await select_area(page, { x: 50, y: 100 }, { x: 850, y: 410 }); await expect(page.locator("[data-map-selected]")).toHaveCount(7)
    const rectangle = page.locator('[data-map-decoration="box"]'), at = (await rectangle.boundingBox())!
    await page.mouse.move(at.x + 80, at.y + 40); await page.mouse.down(); await page.mouse.move(at.x + 123, at.y - 3); await page.mouse.up()
    await expect(rectangle).toHaveCSS("left", "120px"); await expect(rectangle).toHaveCSS("top", "280px"); await expect(rectangle).toHaveCSS("width", "160px"); await expect(rectangle).toHaveCSS("height", "80px")
    await expect(wire).toHaveCSS("left", "680px"); await expect(wire.locator(".desk_map_elbow_line")).toHaveAttribute("d", originalWire!)
    expect((await edge.getAttribute("d"))!.match(/-?\d+/g)!.map(Number)).toEqual(originalEdge.map((value, i) => value + (i % 2 ? -40 : 40)))
    const a = page.locator('[data-map-id="a"]'), head = (await a.locator(".desk_map_node_head").boundingBox())!
    await page.mouse.move(head.x + 12, head.y + 12); await page.mouse.down(); await page.mouse.move(head.x + 132, head.y + 92)
    await expect(a).toHaveCSS("left", "240px"); await page.keyboard.press("Escape"); await page.mouse.up(); await expect(a).toHaveCSS("left", "120px")
    await expect(page.locator("[data-map-selected]")).toHaveCount(7)
    const start = await world_screen(page, { x: 900, y: 500 }), end = await world_screen(page, { x: 1000, y: 600 })
    await page.keyboard.down("Shift"); await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(end.x, end.y); await expect(page.locator("[data-map-selected]")).toHaveCount(0)
    await page.keyboard.press("Escape"); await page.mouse.up(); await page.keyboard.up("Shift"); await expect(page.locator("[data-map-selected]")).toHaveCount(7)
    await page.keyboard.press("Escape"); await expect(page.locator("[data-map-selected]")).toHaveCount(0)
})
test("elbow-only groups retain half-grid precision", async ({ page }) => {
    await selection_fixture(page)
    await page.locator('[data-map-action="elbow"]').click(); await page.locator(".desk_map_surface").click({ position: { x: 800, y: 600 } }); await page.keyboard.press("Escape")
    await select_area(page, { x: 620, y: 250 }, { x: 1080, y: 800 }); await expect(page.locator("[data-map-selected]")).toHaveCount(2)
    const wire = page.locator('[data-map-decoration="wire"]'), segment = wire.locator('[data-map-elbow-segment="1"]'), original = await wire.locator(".desk_map_elbow_line").getAttribute("d")
    const point = await segment.evaluate((element: SVGPathElement) => { const p = element.getPointAtLength(element.getTotalLength() / 2).matrixTransform(element.getScreenCTM()!); return { x: p.x, y: p.y } })
    await page.mouse.move(point.x, point.y); await page.mouse.down(); await page.mouse.move(point.x + 23, point.y + 17); await page.mouse.up()
    await expect(wire).toHaveCSS("left", "660px"); await expect(wire).toHaveCSS("top", "340px"); await expect(wire.locator(".desk_map_elbow_line")).toHaveAttribute("d", original!)
})
test("read-only maps allow highlighting but prohibit group movement", async ({ page }) => {
    await selection_fixture(page, true)
    await select_area(page, { x: 50, y: 100 }, { x: 550, y: 210 }); await expect(page.locator("[data-map-selected]")).toHaveCount(2)
    const a = page.locator('[data-map-id="a"]'), at = (await a.locator(".desk_map_node_head").boundingBox())!
    await page.mouse.move(at.x + 12, at.y + 12); await page.mouse.down(); await page.mouse.move(at.x + 92, at.y + 52); await page.mouse.up()
    await expect(a).toHaveCSS("left", "80px"); await expect(a).toHaveCSS("top", "120px")
    expect(await page.evaluate(async () => JSON.parse(await (await (await (await navigator.storage.getDirectory()).getFileHandle("selection-board.json")).getFile()).text()).positions.a.x)).toBe(80)
})

test("root map uses the reference arrangement with an expanded mounted-media viewport", async ({ page }) => {
    await page.goto("/desk"); await select_menu(page, "file:///"); await map_on(page)
    await page.locator(".desk_map_breadcrumbs").getByRole("button", { name: "/", exact: true }).click()
    const box = (id: number) => page.locator(`[data-map-decoration="root-group-${id}"]`), node = (name: string) => page.locator(`[data-map-id="file:/${name}"]`)
    await expect(box(0)).toHaveCSS("left", "0px"); await expect(box(0)).toHaveCSS("width", "320px")
    await expect(box(2)).toHaveCSS("top", "0px"); await expect(box(2)).toHaveCSS("left", "320px")
    await expect(box(1)).toHaveCSS("left", "520px"); await expect(box(1)).toHaveCSS("height", "320px")
    await expect(box(3)).toHaveCSS("top", "120px"); await expect(box(5)).toContainText("Mounted Media")
    await expect(node("bin")).toHaveCSS("left", "560px"); await expect(node("opt")).toHaveCSS("top", "40px")
    await expect(node("media")).toHaveCSS("left", "760px"); await expect(node("media")).toHaveCSS("height", "320px"); await expect(node("media").locator(".desk_map_preview_toggle")).toHaveAttribute("aria-pressed", "true")
    await expect(node("media").locator(":scope > .desk_map_subdesk")).toBeVisible()
    await page.screenshot({ path: ".cache/map-root-reference.png" })
})

test("centered borders and joining corners update while nodes move", async ({ page }) => {
    await selection_fixture(page)
    await page.evaluate(async () => {
        const writer = await (await (await navigator.storage.getDirectory()).getFileHandle("selection-board.json")).createWritable()
        await writer.write(JSON.stringify({ version: 1, positions: { a: { x: 80, y: 120, width: 160, height: 40 }, b: { x: 240, y: 120, width: 160, height: 40 }, c: { x: 80, y: 160, width: 160, height: 40 } }, routes: {}, decorations: [{ id: "box", kind: "rectangle", x: 240, y: 160, width: 160, height: 40, text: "", color: "#56b7c7", border: "primary" }] })); await writer.close()
    })
    await page.reload(); await edit_on(page); await select_menu(page, "file:///"); await map_on(page)
    const a = page.locator('[data-map-id="a"]'), b = page.locator('[data-map-id="b"]'), rectangle = page.locator('[data-map-decoration="box"]')
    await expect(a).toHaveCSS("border-bottom-right-radius", "0px")
    await expect(b).toHaveCSS("border-bottom-left-radius", "0px")
    await expect(rectangle).toHaveCSS("border-top-left-radius", "0px")
    await expect.poll(() => a.evaluate(element => getComputedStyle(element, "::after").left)).toBe("-1px")
    await expect.poll(() => rectangle.evaluate(element => getComputedStyle(element, "::after").borderTopWidth)).toBe("2px")
    const p = await world_screen(page, { x: 100, y: 140 })
    await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(p.x - 40, p.y - 80); await page.mouse.up()
    await expect(a).toHaveCSS("border-bottom-right-radius", "9.6px")
    await page.screenshot({ path: ".cache/map-joined-corners.png" })
})

test("cancelled map gestures leave geometry and saved bytes unchanged", async ({ page }) => {
    await selection_fixture(page)
    const original = await page.evaluate(async () => (await (await (await navigator.storage.getDirectory()).getFileHandle("selection-board.json")).getFile()).text())
    const a=page.locator('[data-map-id="a"]'), surface=page.locator(".desk_map_surface")
    async function cancel_drag(x:number,y:number,dx:number,dy:number,pointer=false) {
        await surface.focus(); await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x+dx,y+dy)
        if(pointer) await surface.evaluate(element=>element.dispatchEvent(new PointerEvent("pointercancel",{pointerId:1,bubbles:true})))
        else await page.keyboard.press("Escape")
        await page.mouse.up()
    }
    const p=await world_screen(page,{x:100,y:140});await test.step("cancel node",async()=>{await cancel_drag(p.x,p.y,80,40);await expect(a).toHaveCSS("left","80px")})
    const resize=(await a.locator(".desk_map_resize").boundingBox())!;await test.step("cancel resize",async()=>{await cancel_drag(resize.x+8,resize.y+8,80,40,true);await expect(a).toHaveCSS("width","120px")})
    const edge=(await page.locator('[data-map-decoration="box"] [data-map-resize="e"]').boundingBox())!;await test.step("cancel rectangle",async()=>{await cancel_drag(edge.x+6,edge.y+6,80,40);await expect(page.locator('[data-map-decoration="box"]')).toHaveCSS("width","160px")})
    const wire=page.locator('[data-map-decoration="wire"]'), path=await wire.locator(".desk_map_elbow_line").getAttribute("d")
    const segment=await wire.locator('[data-map-elbow-segment="1"]').evaluate((element:SVGPathElement)=>{const point=element.getPointAtLength(element.getTotalLength()/2).matrixTransform(element.getScreenCTM()!);return{x:point.x,y:point.y}})
    await test.step("cancel elbow",async()=>{await cancel_drag(segment.x,segment.y,40,40);await expect(wire.locator(".desk_map_elbow_line")).toHaveAttribute("d",path!)})
    await expect(page.locator("#desk")).toHaveAttribute("data-display-mode","map")
    await page.reload(); await edit_on(page);await select_menu(page,"file:///");await map_on(page);await expect(a).toHaveCSS("left","80px")
    expect(await page.evaluate(async () => (await (await (await navigator.storage.getDirectory()).getFileHandle("selection-board.json")).getFile()).text())).toBe(original)
    expect(await page.evaluate(()=>Object.keys(localStorage).some(key=>key.startsWith("jazu:map:unsaved:")))).toBe(false)
})
test("failed saves retain edits for retry and downloadable recovery after reload", async ({ page }) => {
    await selection_fixture(page)
    await page.evaluate(()=>{
        const original=FileSystemFileHandle.prototype.createWritable
        ;(window as any).failMapWrites=true
        FileSystemFileHandle.prototype.createWritable=function(options){if(this.name==="selection-board.json"&&(window as any).failMapWrites)return Promise.reject(new DOMException("Test disk full","QuotaExceededError"));return original.call(this,options)}
    })
    const a=page.locator('[data-map-id="a"]'), retry=page.getByRole("button",{name:"Retry unsaved maps",exact:true})
    await a.focus();await page.keyboard.press("Shift+ArrowRight");await expect(a).toHaveCSS("left","120px");await expect(retry).toBeVisible()
    expect(await page.evaluate(async()=>JSON.parse(await(await(await(await navigator.storage.getDirectory()).getFileHandle("selection-board.json")).getFile()).text()).positions.a.x)).toBe(80)
    await page.screenshot({path:".cache/map-failed-save-recovery.png"});await page.evaluate(()=>{(window as any).failMapWrites=false});await retry.click();await expect(retry).toBeHidden()
    await expect.poll(()=>page.evaluate(async()=>JSON.parse(await(await(await(await navigator.storage.getDirectory()).getFileHandle("selection-board.json")).getFile()).text()).positions.a.x)).toBe(120)
    await page.evaluate(()=>{(window as any).failMapWrites=true});await a.focus();await page.keyboard.press("Shift+ArrowRight");await expect(retry).toBeVisible()
    page.once("dialog",dialog=>dialog.accept());await page.reload(); await edit_on(page);await select_menu(page,"file:///");await map_on(page);await expect(a).toHaveCSS("left","120px")
    const downloadButton=page.getByRole("button",{name:"Download unsaved maps",exact:true});await expect(retry).toBeHidden();await expect(downloadButton).toBeVisible()
    const [download]=await Promise.all([page.waitForEvent("download"),downloadButton.click()]);expect(JSON.parse(await readFile((await download.path())!,"utf8")).positions.a.x).toBe(160)
    expect(await page.evaluate(async()=>JSON.parse(await(await(await(await navigator.storage.getDirectory()).getFileHandle("selection-board.json")).getFile()).text()).positions.a.x)).toBe(120)
})

test("cancelled and sub-cell folder pans do not write viewport offsets",async({page})=>{
    await page.goto("/desk")
    await page.evaluate(async()=>{const dir=await(await navigator.storage.getDirectory()).getDirectoryHandle("Safe pan",{create:true});await dir.getFileHandle("note.txt",{create:true})})
    await select_menu(page,"file:///");await map_on(page)
    const node=page.locator('[data-map-id="file:/home/user/Safe pan"]');await node.locator(".desk_map_preview_toggle").click();await expect(node.locator(".desk_map_subdesk")).toBeVisible()
    await expect.poll(()=>page.evaluate(async()=>{try{return JSON.parse(await(await(await(await navigator.storage.getDirectory()).getFileHandle(".jazu-desktop.json")).getFile()).text()).positions["file:./Safe pan"]?.preview}catch{return false}})).toBe(true)
    const original=await page.evaluate(async()=>{const file=await(await(await navigator.storage.getDirectory()).getFileHandle(".jazu-desktop.json")).getFile();return{text:await file.text(),modified:file.lastModified}})
    const pane=(await node.locator(".desk_map_subdesk").boundingBox())!,surface=page.locator(".desk_map_surface")
    await surface.focus();await page.mouse.move(pane.x+pane.width-10,pane.y+10);await page.mouse.down();await page.mouse.move(pane.x+pane.width-3,pane.y+17);await page.mouse.up()
    await surface.focus();await page.mouse.move(pane.x+pane.width-10,pane.y+10);await page.mouse.down();await page.mouse.move(pane.x+pane.width-50,pane.y+50);await page.keyboard.press("Escape");await page.mouse.up()
    await select_menu(page,"file:///");await page.locator(".desk_side_mode").click();await page.locator(".desk_side_mode").click();await expect(node.locator(".desk_map_subdesk")).toBeVisible()
    expect(await page.evaluate(async()=>{const file=await(await(await navigator.storage.getDirectory()).getFileHandle(".jazu-desktop.json")).getFile();return{text:await file.text(),modified:file.lastModified}})).toEqual(original)
})

test("queued reverse edits and stalled saves keep the latest recovery snapshot",async({page})=>{
    await selection_fixture(page)
    await page.evaluate(()=>{
        const original=FileSystemFileHandle.prototype.createWritable;let hold=true
        FileSystemFileHandle.prototype.createWritable=function(options){if(this.name==="selection-board.json"&&hold){hold=false;return new Promise(resolve=>{(window as any).releaseMapWrite=()=>original.call(this,options).then(resolve)})}return original.call(this,options)}
    })
    const a=page.locator('[data-map-id="a"]');await a.focus();await page.keyboard.press("Shift+ArrowRight")
    await expect(page.getByRole("button",{name:"Download unsaved maps",exact:true})).toBeHidden()
    await expect.poll(()=>page.evaluate(()=>typeof(window as any).releaseMapWrite)).toBe("function")
    await a.focus();await page.keyboard.press("Shift+ArrowLeft");await expect(a).toHaveCSS("left","80px")
    await a.focus();await page.keyboard.press("Shift+ArrowRight");await expect(a).toHaveCSS("left","120px")
    expect(await page.evaluate(()=>JSON.parse(Object.entries(localStorage).find(([key])=>key.startsWith("jazu:map:unsaved:"))![1]).json).then(JSON.parse).then(value=>value.positions.a.x)).toBe(120)
    await page.evaluate(()=>{(window as any).releaseMapWrite()})
    await expect.poll(()=>page.evaluate(async()=>JSON.parse(await(await(await(await navigator.storage.getDirectory()).getFileHandle("selection-board.json")).getFile()).text()).positions.a.x)).toBe(120)
    await expect(page.getByRole("button",{name:"Download unsaved maps",exact:true})).toBeHidden()
})

test("unreadable layout files disable editing instead of allowing unsavable changes",async({page})=>{
    await selection_fixture(page)
    await page.evaluate(async()=>{const writer=await(await(await navigator.storage.getDirectory()).getFileHandle("selection-board.json")).createWritable();await writer.write("broken layout");await writer.close()})
    await page.reload(); await edit_on(page);await select_menu(page,"file:///");await map_on(page)
    await expect(page.locator(".desk_map_view")).toHaveAttribute("data-map-readonly","");await expect(page.locator('[data-map-action="rectangle"]')).toBeHidden();await expect(page.locator(".desk_map_status")).not.toHaveText("")
    const a=page.locator('[data-map-id="a"]');await expect(a).toBeVisible();const left=await a.evaluate(element=>element.style.left);await a.focus();await page.keyboard.press("Shift+ArrowRight");await expect(a).toHaveCSS("left",left)
    expect(await page.evaluate(async()=>(await(await(await navigator.storage.getDirectory()).getFileHandle("selection-board.json")).getFile()).text())).toBe("broken layout")
})

test("Shared Computer root accepts saved metadata and preserves its file while opening",async({page})=>{
    await page.goto("/desk")
    const original=await page.evaluate(async()=>{
        const key=`${location.pathname}:file:///:${document.querySelector<HTMLElement>("#desk")!.dataset.compute||"vfs"}:/`,bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(":"+key)),name=[...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,"0")).join("")+".json"
        const root=await navigator.storage.getDirectory(),maps=await(await root.getDirectoryHandle(".jazu",{create:true})).getDirectoryHandle("maps",{create:true})
        const value={version:1,positions:{"file:/home":{x:240,y:120,width:320,height:200,preview:true}},routes:{},decorations:[],root_groups:true,root_layout_version:3,metadata:{label:"My custom root"}}
        const handle=await maps.getFileHandle(name,{create:true}),writer=await handle.createWritable();await writer.write(JSON.stringify(value,null,2));await writer.close();const file=await handle.getFile();return{name,text:await file.text(),modified:file.lastModified}
    })
    await select_menu(page,"file:///");await map_on(page);await page.locator(".desk_map_breadcrumbs").getByRole("button",{name:"/",exact:true}).click()
    const home=page.locator('[data-map-id="file:/home"]');await expect(home).toHaveCSS("left","240px");await expect(home).toHaveCSS("top","120px");await expect(page.locator(".desk_map_group_title")).toHaveCount(0);await expect(page.locator(".desk_map_view")).not.toHaveAttribute("data-map-readonly","")
    const read=()=>page.evaluate(async(name)=>{const root=await navigator.storage.getDirectory(),maps=await(await root.getDirectoryHandle(".jazu")).getDirectoryHandle("maps"),file=await(await maps.getFileHandle(name)).getFile();return{text:await file.text(),modified:file.lastModified}},original.name)
    expect(await read()).toEqual({text:original.text,modified:original.modified})
    await home.focus();await page.keyboard.press("Shift+ArrowRight");await expect.poll(async()=>JSON.parse((await read()).text).positions["file:./home"]?.x).toBe(280)
    const saved=JSON.parse((await read()).text);expect(saved.root_groups).toBe(true);expect(saved.root_layout_version).toBe(3);expect(saved.metadata).toEqual({label:"My custom root"})
    await page.reload(); await edit_on(page);await select_menu(page,"file:///");await map_on(page);await page.locator(".desk_map_breadcrumbs").getByRole("button",{name:"/",exact:true}).click();await expect(home).toHaveCSS("left","280px")
})

test("elbow tools draw straight lines in all directions and keep them straight after reload",async({page})=>{
    await page.goto("/desk/network"); await edit_on(page);await expect(page.locator(".desk_map_node").first()).toBeVisible()
    const base=await page.locator(".desk_map_canvas").evaluate(element=>{const surface=element.parentElement!.getBoundingClientRect(),m=new DOMMatrix(getComputedStyle(element).transform);return{x:Math.round((surface.width*.55-m.e)/m.a/20)*20,y:Math.round((surface.height*.2-m.f)/m.d/20)*20}})
    const tool=page.getByRole("button",{name:"Draw elbow connector",exact:true});await tool.click()
    const cases=[{x:base.x,y:base.y,dx:180,dy:0},{x:base.x+200,y:base.y+60,dx:-180,dy:0},{x:base.x,y:base.y+120,dx:0,dy:180},{x:base.x+200,y:base.y+300,dx:0,dy:-180}]
    const records:{id:string,path:string}[]=[]
    for(const [index,item] of cases.entries()){
        const start=await world_screen(page,item),end=await world_screen(page,{x:item.x+item.dx,y:item.y+item.dy})
        await page.mouse.move(start.x,start.y);await page.mouse.down();await page.mouse.move(end.x,end.y,{steps:4})
        const values=await page.locator(".desk_map_draft .desk_map_elbow_line").getAttribute("d");expect(values!.match(/[ML]/g)).toHaveLength(2)
        await page.mouse.up();const arrow=page.locator(".desk_map_decoration_elbow:not(.desk_map_draft)").nth(index),line=arrow.locator(".desk_map_elbow_line")
        const points=await line.evaluate(element=>element.getAttribute("d")!.match(/-?\d+/g)!.map(Number));expect(points).toHaveLength(4)
        expect(points[2]-points[0]).toBe(item.dx);expect(points[3]-points[1]).toBe(item.dy)
        await expect(arrow).toHaveCSS(item.dy===0?"height":"width","20px")
        records.push({id:(await arrow.getAttribute("data-map-decoration"))!,path:(await line.getAttribute("d"))!})
    }
    await page.keyboard.press("Escape")
    const first=page.locator(`[data-map-decoration="${records[0].id}"]`)
    await first.locator('[data-map-elbow-endpoint="end"]').focus();await page.keyboard.press("ArrowDown")
    await expect(first.locator(".desk_map_elbow_line")).not.toHaveAttribute("d",records[0].path)
    await first.locator('[data-map-elbow-endpoint="end"]').focus();await page.keyboard.press("ArrowUp")
    await expect(first.locator(".desk_map_elbow_line")).toHaveAttribute("d",records[0].path)
    await expect.poll(()=>page.evaluate(()=>Object.keys(localStorage).some(key=>key.startsWith("jazu:map:unsaved:")))).toBe(false)
    expect(await page.evaluate(async()=>{const root=await navigator.storage.getDirectory(),maps=await(await root.getDirectoryHandle(".jazu")).getDirectoryHandle("maps");const names:string[]=[];for await(const item of maps.values())names.push(item.name);return names.every(name=>name.endsWith(".json"))})).toBe(true)
    await page.reload(); await edit_on(page)
    for(const item of records)await expect(page.locator(`[data-map-decoration="${item.id}"] .desk_map_elbow_line`)).toHaveAttribute("d",item.path)
})
