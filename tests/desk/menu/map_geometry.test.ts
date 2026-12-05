import { test } from "node:test"
import assert from "node:assert/strict"
import { connector, move_segment, orthogonal, snap, snap_connector, elbow_points, move_endpoint, elbow_bounds, resize_rectangle } from "../../../desk/menu/map/geometry.ts"
import { read_document, next_endpoint_style } from "../../../desk/menu/map/document.ts"
test("connector elbows stay orthogonal and keep ports fixed when end or middle segments move", () => {
    const from = { x: 160, y: 80 }, to = { x: 400, y: 240 }, points = connector(from, to)
    for (let index = 0; index < points.length - 1; index++) {
        const next = connector(from, to, move_segment(points, index, { x: 93, y: 51 }))
        assert.deepEqual(next[0], from); assert.deepEqual(next.at(-1), to)
        for (let n = 1; n < next.length; n++) assert.ok(next[n].x === next[n - 1].x || next[n].y === next[n - 1].y)
        assert.ok(next.every(point => point.x % 20 === 0 && point.y % 20 === 0))
    }
    assert.equal(snap(93), 80); assert.equal(snap(-93), -80)
    assert.equal(orthogonal([{ x: 0, y: 0 }, { x: 40, y: 40 }]).length, 3)
})
test("persisted maps reject malformed coordinates, image protocols and oversized resource dimensions", () => {
    const value = read_document({ version: 1, positions: { good: { x: 40, y: 80, width: 120 }, bad: { x: 0, y: Infinity }, huge: { x: 0, y: 0, width: 1e9 } }, routes: { good: [{ x: 0, y: 0 }], bad: [{ x: NaN, y: 0 }] }, decorations: [{ id: "unsafe", x: 0, y: 0, width: 40, height: 40, kind: "image", text: "", color: "#000000", image: "javascript:alert(1)" }] })
    assert.deepEqual(value.positions.good, { x: 40, y: 80, width: 120 }); assert.equal(value.positions.bad, undefined); assert.equal(value.positions.huge.width, undefined)
    assert.equal(value.routes.bad, undefined); assert.deepEqual(value.decorations, [])
})

test("dragging elbows onto adjacent sides merges duplicate and reversed segments", () => {
    const from = { x: 0, y: 0 }, to = { x: 240, y: 80 }, points = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 40 }, { x: 160, y: 40 }, { x: 160, y: 80 }, to]
    const merged = connector(from, to, move_segment(points, 2, { x: 0, y: -40 }))
    assert.deepEqual(merged, [from, { x: 160, y: 0 }, { x: 160, y: 80 }, to])
    assert.deepEqual(orthogonal([{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 80 }]), [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 80 }])
})

test("preview flags, fill and custom borders survive bounded document loading", () => {
    const value = read_document({ version: 1, positions: { folder: { x: 40, y: 80, preview: true } }, decorations: [{ id: "box", x: 0, y: 0, width: 160, height: 80, kind: "rectangle", text: "", color: "#123456", border: "#abcdef", fill: true }] })
    assert.equal(value.positions.folder.preview, true); assert.equal(value.decorations[0].border, "#abcdef"); assert.equal(value.decorations[0].fill, true)
})

test("drawn elbows preserve drag direction and orthogonal grid segments when resized", () => {
    for (const width of [20, 40, 60, 120, 240]) for (const reverse_x of [false, true]) for (const reverse_y of [false, true]) {
        const points = elbow_points(width, 160, reverse_x, reverse_y)
        assert.deepEqual(points[0], { x: reverse_x ? width : 0, y: reverse_y ? 160 : 0 })
        assert.deepEqual(points.at(-1), { x: reverse_x ? 0 : width, y: reverse_y ? 0 : 160 })
        assert.ok(points.every(p => p.x % 20 === 0 && p.y % 20 === 0))
        for (let i = 1; i < points.length; i++) assert.ok(points[i].x === points[i - 1].x || points[i].y === points[i - 1].y)
    }
    const saved = read_document({ version: 1, positions: {}, routes: {}, decorations: [{ id: "arrow", x: 40, y: 80, width: 240, height: 160, kind: "elbow", text: "", color: "#123456", reverse_x: true, reverse_y: true }] })
    assert.equal(saved.decorations[0].kind, "elbow"); assert.equal(saved.decorations[0].reverse_x, true); assert.equal(saved.decorations[0].reverse_y, true)
})

test("connector snapping allows half cells and rejects finer steps", () => {
    assert.equal(snap_connector(14), 20); assert.equal(snap_connector(29), 20); assert.equal(snap_connector(31), 40)
    assert.equal(snap_connector(-14), -20)
    const points = connector({ x: 0, y: 20 }, { x: 120, y: 100 })
    assert.ok(points.some(p => p.x === 60))
    const moved = move_segment(points, 1, { x: 13, y: 0 })
    assert.ok(moved.some(p => p.x === 80)); assert.ok(moved.every(p => p.x % 20 === 0 && p.y % 20 === 0))
    const saved = read_document({ version: 1, positions: {}, routes: {}, decorations: [{ id: "half", x: 20, y: 20, width: 20, height: 20, kind: "elbow", text: "", color: "#123456" }] })
    assert.equal(saved.decorations[0].width, 20)
})

test("free elbow endpoints and sides edit their path independently on the half grid", () => {
    const initial = [{ x: 40, y: 60 }, { x: 140, y: 60 }, { x: 140, y: 180 }, { x: 240, y: 180 }]
    const start = move_endpoint(initial, 0, { x: -23, y: 17 })
    assert.deepEqual(start[0], { x: 20, y: 80 }); assert.deepEqual(start.at(-1), initial.at(-1))
    const end = move_endpoint(start, start.length - 1, { x: 17, y: -43 })
    assert.deepEqual(end[0], start[0]); assert.deepEqual(end.at(-1), { x: 260, y: 140 })
    const side = orthogonal([end[0], ...move_segment(end, 1, { x: -17, y: 7 }), end.at(-1)!])
    assert.deepEqual(side[0], end[0]); assert.deepEqual(side.at(-1), end.at(-1)); assert.equal(side[1].x, 120)
    for (const points of [start, end, side, move_endpoint([{ x: 0, y: 0 }, { x: 80, y: 0 }], 0, { x: 0, y: 23 })]) {
        assert.ok(points.every(p => p.x % 20 === 0 && p.y % 20 === 0))
        for (let i = 1; i < points.length; i++) assert.ok(points[i].x === points[i - 1].x || points[i].y === points[i - 1].y)
    }
    const bounds = elbow_bounds(side), item = { id: "route", kind: "elbow", text: "", color: "#123456", ...bounds }
    const loaded = read_document({ version: 1, positions: {}, routes: {}, decorations: [item] }).decorations[0]
    assert.deepEqual(loaded.points, bounds.points)
    assert.deepEqual(loaded.points!.map(p => ({ x: p.x + loaded.x, y: p.y + loaded.y })), side)
    assert.equal(read_document({ version: 1, decorations: [{ ...item, points: [{ x: NaN, y: 0 }] }] }).decorations[0].points, undefined)
})

test("rectangle edges preserve the opposite edge and cannot shrink below a cell", () => {
    const box = { x: 80, y: 80, width: 200, height: 120 }
    assert.deepEqual(resize_rectangle(box, "nw", { x: -43, y: -17 }), { x: 40, y: 80, width: 240, height: 120 })
    assert.deepEqual(resize_rectangle(box, "w", { x: 999, y: 99 }), { x: 240, y: 80, width: 40, height: 120 })
    assert.deepEqual(resize_rectangle(box, "se", { x: 43, y: 77 }), { x: 80, y: 80, width: 240, height: 200 })
    for (const edge of ["n", "ne", "e", "se", "s", "sw", "w", "nw"]) {
        const at = resize_rectangle(box, edge, { x: 23, y: 47 })
        assert.ok(Object.values(at).every(v => v % 40 === 0))
    }
})
test("map documents retain snapped folder pans, theme text and endpoint styles", () => {
    const value = read_document({ version: 1, positions: { folder: { x: 40, y: 40, viewport: { x: -51, y: 29 } } }, decorations: [{ id: "text", kind: "text", x: 0, y: 0, width: 160, height: 80, color: "primary", text: "Theme text" }, { id: "arrow", kind: "elbow", x: 0, y: 0, width: 160, height: 80, color: "#123456", text: "", start_style: "diamond", end_style: "none" }] })
    assert.deepEqual(value.positions.folder.viewport, { x: -40, y: 40 })
    assert.equal(value.decorations[0].color, "primary"); assert.equal(value.decorations[1].start_style, "diamond"); assert.equal(value.decorations[1].end_style, "none")
    assert.equal(next_endpoint_style("none"), "arrow"); assert.equal(next_endpoint_style("arrow"), "diamond"); assert.equal(next_endpoint_style("diamond"), "none")
})

test("annotations and elbows retain their explicit theme or custom paint", () => {
    const base = { x: 0, y: 0, width: 160, height: 80, text: "", color: "#56b7c7" }
    const value = read_document({ version: 1, decorations: [
        { ...base, id: "old-text", kind: "text" }, { ...base, id: "old-elbow", kind: "elbow" },
        { ...base, id: "explicit-cyan", kind: "elbow" }, { ...base, id: "custom", kind: "text", color: "#aa2244" },
        { ...base, id: "theme-elbow", kind: "elbow", color: "primary" }, { ...base, id: "rectangle", kind: "rectangle" },
    ] })
    assert.deepEqual(value.decorations.map(item => item.color), ["#56b7c7", "#56b7c7", "#56b7c7", "#aa2244", "primary", "#56b7c7"])
})

test("straight elbow paths keep their direction through editing and persistence",()=>{
    for(const [width,height] of [[160,0],[0,160]]) for(const reverse of [false,true]){
        const points=elbow_points(width,height,reverse,reverse);assert.equal(points.length,2)
        assert.deepEqual(points[0],{x:reverse?width:0,y:reverse?height:0});assert.deepEqual(points[1],{x:reverse?0:width,y:reverse?0:height})
        const item={id:"straight",kind:"elbow",text:"",color:"primary",...elbow_bounds(points)}
        const loaded=read_document({version:1,positions:{},routes:{},decorations:[item]});assert.deepEqual(loaded.decorations[0].points,points)
    }
    const initial=[{x:0,y:0},{x:80,y:0},{x:80,y:80},{x:160,y:80}]
    assert.deepEqual(move_endpoint(initial,3,{x:0,y:-80}),[{x:0,y:0},{x:160,y:0}])
})
