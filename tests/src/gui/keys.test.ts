import { test } from "node:test"
import assert from "node:assert/strict"
import { wayland_chord } from "../../../src/gui/io/keys.ts"
test("Wayland chords release modifiers in reverse order and reject ambiguous or executable input", () => {
    assert.deepEqual(wayland_chord("Super+Alt+ArrowLeft"), ["-M", "logo", "-M", "alt", "-P", "Left", "-p", "Left", "-m", "alt", "-m", "logo"])
    for (const value of ["", "+a", "Ctrl++c", "Ctrl+", "a+b", "Ctrl+Control+c", "Alt+Tab;shutdown", "-P", "a".repeat(81)]) assert.throws(() => wayland_chord(value), /Invalid/)
    assert.deepEqual(wayland_chord("a"), ["-P", "a", "-p", "a"])
})
