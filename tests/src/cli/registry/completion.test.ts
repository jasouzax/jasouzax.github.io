/* A registry change automatically reaches every generated shell completion. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { completion_script } from "../../../../src/cli/registry/completion.ts"
import { completion_words } from "../../../../src/cli/registry.ts"

test("all supported shells complete every registered flag", () => {
    for (const shell of ["bash", "zsh", "fish"]) {
        const script = completion_script(shell)
        for (const word of completion_words()) assert(script.includes(shell === "fish" ? `-l ${word.slice(2)}` : word))
    }
    assert.throws(() => completion_script("unknown"), /bash, zsh or fish/)
})
