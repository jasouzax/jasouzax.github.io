import { test } from "node:test"
import assert from "node:assert/strict"
import { motion_report } from "../../../engine/check/motion.ts"
import { print_report } from "../../../src/step/report.ts"

test("motion audits inspect all supplied CSS while preserving selector and keyframe evidence", () => {
    const rows = motion_report(new Map([
        ["inline/loading.css", '@keyframes shine{from{opacity:0}to{transform:translateX(100%);background-position:100% 0}}'],
        ["themes/second.css", '/* transition:all */a{content:"transition:all";transition: .2s opacity cubic-bezier(.2,.8,.2,1),height .4s,visibility 0s .4s}b{transition-property:--progress;color:red}c{transition:none}d{transition-duration:1s}'],
        ["themes/first.css", '@media screen{a{transition:color .1s,scale .3s}}'],
        ["runtime.js", 'transition:all'],
    ]))
    assert(rows.some(row => row.file === "inline/loading.css" && row.kind === "keyframe" && row.property === "background-position" && row.category === "paint"))
    assert(rows.some(row => row.file === "themes/first.css" && row.property === "scale" && row.category === "compositor candidate"))
    assert(rows.some(row => row.selector === "a" && row.property === "height" && row.category === "layout"))
    assert(rows.some(row => row.selector === "a" && row.property === "visibility" && row.category === "discrete state"))
    assert(rows.some(row => row.selector === "b" && row.category === "dynamic/unresolved"))
    assert(rows.some(row => row.selector === "d" && row.property === "all" && row.category === "dynamic/unresolved"))
    assert(!rows.some(row => row.selector === "c" || row.file === "runtime.js"))
    assert.equal(rows.filter(row => row.property === "all").length, 1, "CSS strings and comments are not declarations")
    assert.equal(rows.length, 10)
})

test("the fresh motion report lists property work independently from capability tiers", async () => {
    const previous = console.log, lines: string[] = []
    try {
        console.log = (...values: unknown[]) => { lines.push(values.join(" ")) }
        await print_report("missing-site", { report: "motion" }, new Map([["themes/current.css", 'a{transition:height .5s,transform .5s}']]))
        assert(lines.some(line => line.includes('layout: 1')))
        assert(lines.some(line => line.includes('themes/current.css:1') && line.includes('height [layout]')))
        assert(!lines.some(line => line.includes('MDN')))
    } finally { console.log = previous }
})

test("timing metadata and explicitly zero-duration transitions are discrete, not continuous paint work", () => {
    const rows = motion_report(new Map([["reduced.css", '@keyframes caret{from{opacity:0;animation-timing-function:steps(2,end)}}a{transition:0s}b{transition-property:height;transition-duration:0s}c{transition:color .2s}d{transition-duration:0s}']]))
    assert.equal(rows.find(row => row.property === 'animation-timing-function')?.category, 'discrete state')
    assert.equal(rows.find(row => row.selector === 'a')?.category, 'discrete state')
    assert.equal(rows.find(row => row.selector === 'b')?.category, 'discrete state')
    assert.equal(rows.find(row => row.selector === 'c')?.category, 'paint')
    assert.equal(rows.find(row => row.selector === 'd')?.category, 'discrete state')
})
