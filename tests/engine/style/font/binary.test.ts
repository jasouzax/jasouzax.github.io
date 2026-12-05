import { test } from "node:test"
import assert from "node:assert/strict"
import { create, type Font } from "fontkit"
import { encode_font, type font_job } from "../../../../engine/style/font/binary.ts"

const job: font_job = { name: "Migration Test", epoch: 0, cell: [120, 100], formats: ["ttf", "woff", "woff2", "colrv0"],
    palettes: { light: ["#123456", "#abcdef"], dark: ["#eeeeee", "#111111"] }, syms: [
        { codepoint: 65, width: 80, path: "M10 90 L40 10 L70 90 Z", layers: [] },
        { codepoint: 0x1f310, width: null, path: "", layers: [
            { path: "M10 10H90V90H10Z", color: "0" }, { path: "M20 50 C20 10 80 10 80 50 Q50 90 20 50Z", color: "1" },
        ] },
    ] }

test("independent font reader decodes Node-generated TTF, WOFF, WOFF2 and COLRv0", () => {
    for (const [format, bytes] of encode_font(job)) {
        const font = create(bytes) as Font
        assert.equal(font.unitsPerEm, 100, format)
        assert(font.hasGlyphForCodePoint(65), format)
        assert(font.hasGlyphForCodePoint(0x1f310), format)
        assert.equal(font.glyphForCodePoint(65).advanceWidth, 80, format)
        if (format === "colrv0") {
            assert.equal(font.COLR?.version, 0)
            assert.equal(font.CPAL?.numPalettes, 2)
            const layers = font.glyphForCodePoint(0x1f310).layers!
            assert.equal(layers.length, 2)
            assert.equal(layers[0].glyph.bbox.maxY, 90)
            assert(layers[1].glyph.path.commands.length > 5)
        } else {
            assert.equal(font.glyphForCodePoint(65).bbox.minY, 10, format)
            assert.equal(font.glyphForCodePoint(65).bbox.maxY, 90, format)
            assert(font.glyphForCodePoint(0x1f310).path.commands.length > 5, format)
        }
    }
})

test("Node font writer rejects invalid paths, palette indices and unsupported formats", () => {
    assert.throws(() => encode_font({ ...job, formats: ["colrv1"] }), /not implemented/)
    assert.throws(() => encode_font({ ...job, syms: [{ codepoint: 65, width: null, path: "M?invalid", layers: [] }] }), /Invalid glyph/)
    assert.throws(() => encode_font({ ...job, formats: ["colrv0"], syms: [{ codepoint: 65, width: null, path: "", layers: [{ path: "M0 0L10 0L0 10Z", color: "9" }] }] }), /Palette index/)
})

test("WOFF2 output is padded to four bytes and its header length matches, for any glyph count", () => {
    for (let count = 1; count <= 12; count++) {
        const syms = Array.from({ length: count }, (_, i) => ({ codepoint: 0x41 + i, width: null, path: `M${i + 1} 10H${40 + i * 3}V80H${i + 1}Z`, layers: [] }))
        const bytes = encode_font({ ...job, formats: ["woff2"], syms }).get("woff2")!
        assert.equal(bytes.length % 4, 0, `${count} glyphs`)
        assert.equal(bytes.readUInt32BE(8), bytes.length, `${count} glyphs`)
    }
})

test("colour glyphs accept literal hex layer colours and append them to the palette", () => {
    const sym = { codepoint: 0xe000, width: 120, path: "", layers: [{ path: "M20 10H40V30H20Z", color: "#ff0000" }, { path: "M40 30H60V50H40Z", color: "#00ff00" }, { path: "M60 50H80V70H60Z", color: "#ff0000" }] }
    const font = create(encode_font({ ...job, formats: ["colrv0"], syms: [sym] }).get("colrv0")!) as Font
    assert.equal(font.glyphForCodePoint(0xe000).layers!.length, 3)
})
