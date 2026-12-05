import { test, expect, type Page } from "./desk_fixture.ts"
import { parseHTML } from "linkedom"
test.use({serviceWorkers:"block"})
async function files(page:Page) {
    if(!await page.locator("#head_menu").evaluate(node=>node.hasAttribute("open")))await page.locator("#head_menu > summary").click()
    const tab=page.locator('.desk_side_tabs_drop[data-path="file:///"]');if(!await tab.evaluate(node=>node.hasAttribute("open")))await tab.locator(":scope > summary").click()
    if(await page.locator("#desk").getAttribute("data-display-mode")!=="map")await page.locator(".desk_side_mode").click()
}
async function prepare(page:Page, readonly=false) {
    await page.route(/\/desk\/?$/,async route=>{
        const response=await route.fetch(),{document}=parseHTML(await response.text()),map=document.querySelector(".desk_map")!
        map.removeAttribute("data-map-auto");map.setAttribute("data-map-kind","overview");map.setAttribute("data-map-storage","/home/user/modes.json");map.toggleAttribute("data-map-readonly",readonly);map.replaceChildren()
        for(const [id,name]of[["a","Visible"],["b","Negative"],["c","Far away"]]) {const node=document.createElement("li"),label=document.createElement("span"),link=document.createElement("a");node.dataset.mapNode=id;label.className="desk_map_label";link.href="file:///home/user/note.txt";link.textContent=name;label.append(link);node.append(label);map.append(node)}
        await route.fulfill({response,body:document.toString()})
    })
    await page.goto("/desk");await page.evaluate(async()=>{
        const root=await navigator.storage.getDirectory(),writer=await(await root.getFileHandle("modes.json",{create:true})).createWritable()
        await writer.write(JSON.stringify({version:1,positions:{a:{x:40,y:80,width:160,height:40},b:{x:-80,y:200,width:40,height:40},c:{x:1400,y:1200,width:160,height:80}},routes:{},decorations:[{id:"note",kind:"text",x:240,y:160,width:240,height:160,text:"Hello world",color:"primary",border:"none"},{id:"box",kind:"rectangle",x:560,y:160,width:160,height:80,text:"",color:"primary",border:"primary",fill:false}],view:{x:120,y:80,scale:1.25}}));await writer.close()
    });await page.reload();await files(page);await expect(page.getByRole("button",{name:"Edit map",exact:true})).toBeEnabled()
}
async function raw(page:Page){return page.evaluate(async()=>{const file=await(await(await navigator.storage.getDirectory()).getFileHandle("modes.json")).getFile();return{text:await file.text(),modified:file.lastModified}})}
async function edit(page:Page){await page.getByRole("button",{name:"Edit map",exact:true}).click();await expect(page.locator(".desk_map_view")).toHaveAttribute("data-map-editing","")}
async function saved(page:Page){await expect(page.getByRole("button",{name:"View map",exact:true})).toBeEnabled()}
test("default view starts at origin, scrolls natively, clips negative space and never saves",async({page})=>{
    await prepare(page);const original=await raw(page),surface=page.locator(".desk_map_surface"),canvas=page.locator(".desk_map_canvas")
    await expect(page.locator(".desk_map_tools button:visible")).toHaveCount(1);await expect(page.locator(".desk_map_grid")).toBeHidden();await expect(canvas).toHaveCSS("transform","none");await expect(surface).toHaveCSS("overflow-x","auto")
    expect(await surface.evaluate(node=>getComputedStyle(node,"::before").display)).toBe("none")
    const bounds=await surface.evaluate(node=>({width:node.clientWidth,height:node.clientHeight,scrollWidth:node.scrollWidth,scrollHeight:node.scrollHeight,left:node.scrollLeft,top:node.scrollTop}));expect(bounds.left).toBe(0);expect(bounds.top).toBe(0);expect(bounds.scrollWidth).toBeGreaterThan(bounds.width);expect(bounds.scrollHeight).toBeGreaterThan(bounds.height);await page.screenshot({path:".cache/map-view-mode.png"})
    await surface.evaluate(node=>{node.scrollLeft=400;node.scrollTop=300});expect(await raw(page)).toEqual(original)
    await edit(page);await expect(page.locator(".desk_map_grid")).toBeVisible();await expect(surface).toHaveCSS("overflow-x","hidden");expect(await canvas.evaluate(node=>new DOMMatrix(getComputedStyle(node).transform).e)).toBe(-400);await saved(page);await page.getByRole("button",{name:"View map",exact:true}).click();await expect(canvas).toHaveCSS("transform","none");expect(await raw(page)).toEqual(original)
})
test("creation shortcuts arm tools, Escape clears them, and image placement waits for a click",async({page})=>{
    await prepare(page);await edit(page);const surface=page.locator(".desk_map_surface")
    for(const [digit,name]of[["1","rectangle"],["2","elbow"],["3","text"]]){await surface.focus();await page.keyboard.press(`Control+${digit}`);await expect(page.locator(`[data-map-action="${name}"]`)).toHaveAttribute("aria-pressed","true");await page.keyboard.press("Escape");await expect(page.locator(`[data-map-action="${name}"]`)).toHaveAttribute("aria-pressed","false")}
    await surface.focus();await page.keyboard.press("Control+1");await surface.click({position:{x:700,y:450}});await expect(page.locator(".desk_map_decoration_rectangle")).toHaveCount(2);await expect(page.locator('[data-map-action="rectangle"]')).toHaveAttribute("aria-pressed","true");await page.keyboard.press("Escape")
    await saved(page);await surface.focus();const chooser=page.waitForEvent("filechooser");await page.keyboard.press("Control+4");await(await chooser).setFiles({name:"pixel.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9v8AAAAASUVORK5CYII=","base64")})
    await expect(page.locator('[data-map-action="image"]')).toHaveAttribute("aria-pressed","true");await expect(page.locator('[data-map-action="image"]')).toHaveAttribute("aria-busy","false");await expect(page.locator(".desk_map_decoration_image")).toHaveCount(0)
    await surface.click({position:{x:500,y:500}});await expect(page.locator(".desk_map_decoration_image")).toHaveCount(1);await page.keyboard.press("Escape");await saved(page)
})
test("text subranges, whole-object styles and nine-way alignment survive view and reload",async({page})=>{
    await prepare(page);await edit(page);const editor=page.getByRole("textbox",{name:"Map annotation",exact:true});await editor.fill("Alpha beta gamma")
    await page.getByLabel("Border",{exact:true}).selectOption("primary");expect(await page.locator('[data-map-decoration="note"]').evaluate(node=>getComputedStyle(node,"::after").borderColor)).not.toBe("rgba(0, 0, 0, 0)")
    await page.getByLabel("Border",{exact:true}).selectOption("none")
    await editor.evaluate(element=>{const text=document.createTreeWalker(element,NodeFilter.SHOW_TEXT).nextNode()!;const range=document.createRange();range.setStart(text,6);range.setEnd(text,10);const selection=window.getSelection()!;selection.removeAllRanges();selection.addRange(range)})
    for(const key of ["b","i","u"])await page.keyboard.press(`Control+${key}`)
    await page.locator('summary[title="Text alignment"]').click();await page.getByRole("button",{name:"Text alignment SE",exact:true}).click()
    await expect(page.locator('[data-map-decoration="note"]')).toHaveCSS("justify-content","flex-end");await expect(page.locator('[data-map-decoration="note"]')).toHaveCSS("text-align","right")
    await page.screenshot({path:".cache/map-text-tools.png"});await saved(page);const doc=JSON.parse((await raw(page)).text),note=doc.decorations.find((item:any)=>item.id==="note");expect(note.align).toBe("se");expect(note.runs.find((run:any)=>run.text==="beta")).toMatchObject({bold:true,italic:true,underline:true});expect(note.runs[0].bold).not.toBe(true)
    await page.locator('summary[title="Text style"]').click();await page.getByRole("button",{name:"Bold",exact:true}).click();await saved(page)
    expect(JSON.parse((await raw(page)).text).decorations.find((item:any)=>item.id==="note").runs.every((run:any)=>run.bold)).toBe(true)
    await page.getByRole("button",{name:"View map",exact:true}).click();await expect(editor).toHaveAttribute("contenteditable","false");await page.reload();await files(page)
    await expect(page.getByRole("textbox",{name:"Map annotation",exact:true})).toHaveText("Alpha beta gamma");await expect(page.locator('[data-map-decoration="note"]')).toHaveCSS("text-align","right")
})
test("View stays disabled with a progress badge until the current save commits",async({page})=>{
    await prepare(page);await edit(page);await page.evaluate(()=>{const original=FileSystemFileHandle.prototype.createWritable;let hold=true;FileSystemFileHandle.prototype.createWritable=function(options){if(this.name==="modes.json"&&hold){hold=false;return new Promise(resolve=>{(window as any).releaseMapSave=()=>original.call(this,options).then(resolve)})}return original.call(this,options)}})
    const editor=page.getByRole("textbox",{name:"Map annotation",exact:true});await editor.focus();const toolbar=await page.locator(".desk_map_tools").boundingBox();await editor.fill("Saving changed text");const view=page.getByRole("button",{name:"View map",exact:true});await expect(view).toBeDisabled();await expect(view.locator(".desk_map_save_badge")).toBeVisible();await expect(view.locator(".desk_map_save_badge")).toHaveText("");expect(await page.locator(".desk_map_tools").boundingBox()).toEqual(toolbar);await expect(page.locator(".desk_map_tools [data-map-action=download_unsaved]")).toHaveCount(0);await expect(page.getByRole("button",{name:"Download unsaved maps",exact:true})).toBeHidden();await expect(page.locator(".desk_map_status")).not.toContainText("Some map edits are unsaved")
    await expect.poll(()=>page.evaluate(()=>typeof(window as any).releaseMapSave)).toBe("function");await page.evaluate(()=>{(window as any).releaseMapSave()});await saved(page);await expect(view.locator(".desk_map_save_badge")).toBeHidden()
})
test("focused objects expose automatic and custom paints with no backup directories",async({page})=>{
    await prepare(page);await edit(page);await page.locator('[data-map-decoration="box"]').click({position:{x:80,y:40}})
    await page.getByRole("combobox",{name:"Fill",exact:true}).selectOption("custom");await page.getByLabel("Fill color",{exact:true}).fill("#aa2244");await expect(page.locator('[data-map-decoration="box"]')).toHaveCSS("background-color","rgb(170, 34, 68)")
    await page.getByRole("combobox",{name:"Border",exact:true}).selectOption("custom");await page.getByLabel("Border color",{exact:true}).fill("#2244aa");await expect.poll(()=>page.locator('[data-map-decoration="box"]').evaluate(element=>getComputedStyle(element,"::after").borderTopColor)).toBe("rgb(34, 68, 170)")
    await page.getByRole("combobox",{name:"Border",exact:true}).selectOption("primary");await page.getByRole("combobox",{name:"Fill",exact:true}).selectOption("primary");await saved(page)
    expect(await page.evaluate(async()=>{const root=await navigator.storage.getDirectory(),names:string[]=[];for await(const item of root.values())names.push(item.name);return names.some(name=>name.includes("backups"))})).toBe(false)
})

test("node paints stay with the focused node and survive reload",async({page})=>{
    await prepare(page);await edit(page);await page.locator('[data-map-id="a"]').focus()
    await page.getByRole("combobox",{name:"Border",exact:true}).selectOption("custom");await page.getByLabel("Border color",{exact:true}).fill("#2244aa");await page.getByRole("combobox",{name:"Fill",exact:true}).selectOption("none");await saved(page)
    const doc=JSON.parse((await raw(page)).text);expect(doc.positions.a.border).toBe("#2244aa");expect(doc.positions.a.background).toBe("none");expect(doc.positions.c.border).toBeUndefined();await expect(page.locator(".desk_map_text_options:visible")).toHaveCount(0)
    await page.reload();await files(page);await expect.poll(()=>page.locator('[data-map-id="a"]').evaluate(node=>getComputedStyle(node,"::after").borderTopColor)).toBe("rgb(34, 68, 170)")
})

test("read-only maps allow grid inspection without exposing creation or save mutations",async({page})=>{
    await prepare(page,true);const original=await raw(page);await edit(page)
    await expect(page.getByRole("group",{name:"Cursor / New",exact:true})).toBeHidden();await expect(page.locator(".desk_map_view")).toHaveAttribute("data-map-readonly","")
    await page.locator('[data-map-id="a"]').focus();await page.keyboard.press("Shift+ArrowRight");await expect(page.locator('[data-map-id="a"]')).toHaveCSS("left","40px")
    await page.getByRole("button",{name:"Zoom in",exact:true}).click();await saved(page);await page.getByRole("button",{name:"View map",exact:true}).click();expect(await raw(page)).toEqual(original)
})


test("a context refresh flushes a just-typed annotation before reading the board again",async({page})=>{
    await prepare(page);await edit(page)
    const editor=page.getByRole("textbox",{name:"Map annotation",exact:true})
    await editor.fill("Keep my last keystroke")
    await page.evaluate(()=>document.dispatchEvent(new CustomEvent("jazu:map-desktop-opened",{detail:{id:"refresh",name:"Refresh"}})))
    await expect.poll(async()=>JSON.parse((await raw(page)).text).decorations.find((item:any)=>item.id==="note").text).toBe("Keep my last keystroke")
    await expect(editor).toHaveText("Keep my last keystroke");await saved(page)
})


test("re-entering edit after a saved camera change stays clean",async({page})=>{
    await prepare(page);await edit(page);await page.getByRole("button",{name:"Zoom in",exact:true}).click();await saved(page)
    const before=await raw(page)
    await page.getByRole("button",{name:"View map",exact:true}).click();await edit(page);await saved(page)
    await page.getByRole("button",{name:"View map",exact:true}).click();expect(await raw(page)).toEqual(before)
})


test("paint and text icons expose tooltips and style panels open above without resizing the toolbar",async({page})=>{
    await prepare(page);await edit(page);await page.getByRole("textbox",{name:"Map annotation",exact:true}).focus()
    for(const title of ["Color","Border","Fill"]) { const field=page.locator(`.desk_map_paint_field[title="${title}"]`);await expect(field.locator(":scope > svg")).toHaveCount(1);expect(await field.evaluate(node=>Array.from(node.childNodes).filter(child=>child.nodeType===3).map(child=>child.textContent).join("").trim())).toBe("") }
    await page.getByRole("combobox",{name:"Color",exact:true}).selectOption("custom");await page.getByLabel("Color (Custom)",{exact:true}).fill("#aa2244");await saved(page)
    expect(JSON.parse((await raw(page)).text).decorations.find((item:any)=>item.id==="note").color).toBe("#aa2244")
    await page.getByRole("combobox",{name:"Color",exact:true}).selectOption("primary");await expect(page.getByLabel("Color (Custom)",{exact:true})).toBeHidden()
    const toolbar=await page.locator(".desk_map_tools").boundingBox()
    for(const [title,panel] of [["Text alignment",".desk_map_alignment_grid"],["Text style",".desk_map_style_panel"]]) { const summary=page.locator(`summary[title="${title}"]`);await expect(summary).toHaveText("");await expect(summary).toHaveCSS("list-style-type","none");await summary.click();await expect(page.locator(panel)).toBeVisible();const bounds=(await page.locator(panel).boundingBox())!;expect(bounds.y+bounds.height).toBeLessThan(toolbar!.y);expect(await page.locator(".desk_map_tools").boundingBox()).toEqual(toolbar);await summary.click() }
    await page.locator('summary[title="Text style"]').click();await page.screenshot({path:".cache/map-compact-toolbar.png"})
})

test("Delete removes a keyboard-focused object while editable text keeps character deletion",async({page})=>{
    await prepare(page);await edit(page)
    const editor=page.getByRole("textbox",{name:"Map annotation",exact:true});await editor.fill("abc");await editor.press("Home");await editor.press("Delete");await expect(editor).toHaveText("bc");await expect(page.locator('[data-map-decoration="note"]')).toHaveCount(1)
    await page.locator('[data-map-decoration="box"]').focus();await page.keyboard.press("Delete");await expect(page.locator('[data-map-decoration="box"]')).toHaveCount(0)
    await page.locator('[data-map-decoration="note"]').focus();await page.keyboard.press("Delete");await expect(page.locator('[data-map-decoration="note"]')).toHaveCount(0);await saved(page)
    expect(JSON.parse((await raw(page)).text).decorations).toEqual([])
    await page.reload();await files(page);await expect(page.locator(".desk_map_decoration")).toHaveCount(0)
})
