import { test } from "node:test"
import assert from "node:assert/strict"
import { seed_root_layout, type Root_Labels } from "../../../../desk/menu/map/root_layout.ts"
import { empty_document, read_document } from "../../../../desk/menu/map/document.ts"
const labels: Root_Labels = { user: "User data - Stored by user", configurations: "Configurations", system: "System - Dynamic", environment: "Environment - Prebuilt", media: "Mounted Media" }
const graph = { nodes: ["home","root","etc","opt","proc","sys","run","tmp","dev","var","usr","lib","bin","sbin","srv","boot","media","mnt"].map(name => ({ id: `file:/${name}`, name, kind: "folder" })), edges: [] }

test("root template matches the reference columns, rows and expanded media area", () => {
    const document = empty_document(); assert.equal(seed_root_layout(document, graph, labels), true)
    assert.equal(document.decorations.length, 5)
    assert.deepEqual(document.positions["file:/media"], { x: 760, y: 40, width: 240, height: 320, preview: true })
    assert.deepEqual(document.positions["file:/tmp"], { x: 360, y: 280, width: 120, height: 40 })
    assert.equal(document.positions["file:/opt"].x, 560); assert.equal(document.positions["file:/opt"].y, 40)
    assert.equal(document.positions["file:/sys"].y, 200)
    const before = structuredClone(document); assert.equal(seed_root_layout(document, graph, labels), false); assert.deepEqual(structuredClone(document), before)
    assert.equal(read_document(document).decorations.length, 5)
})
test("existing boards are never replaced by the root template", () => {
    for (const kind of ["positions", "routes", "decorations"] as const) {
        const document = empty_document()
        if (kind === "positions") document.positions["file:/home"] = { x: 800, y: 400 }
        if (kind === "routes") document.routes["custom"] = []
        if (kind === "decorations") document.decorations.push({ id:"note",kind:"text",x:80,y:40,width:160,height:80,text:"Keep",color:"primary" })
        const before=structuredClone(document); assert.equal(seed_root_layout(document,graph,labels),false); assert.deepEqual(structuredClone(document),before)
    }
})

test("the media viewport is reserved even before a computer has a media directory", () => {
    const document = empty_document(); seed_root_layout(document, { nodes: [], edges: [] }, labels)
    assert.equal(document.positions["file:/media"].preview, true); assert.equal(document.positions["file:/media"].x, 760)
})
