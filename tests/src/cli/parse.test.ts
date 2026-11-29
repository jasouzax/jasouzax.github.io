/* Public word/short/long forms normalize identically; all invalid syntax is rejected before dispatch. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { parse_cli, Syntax_Error } from "../../../src/cli/parse.ts"
import { actions, completion_words } from "../../../src/cli/registry.ts"

test("registry action and modifier words and letters are unique in their scopes", () => {
    for (const entries of [actions, ...actions.map(action => action.modifiers)]) {
        for (const key of ["word", "letter"] as const) assert.equal(new Set(entries.map(entry => entry[key])).size, entries.length)
    }
    assert.equal(new Set(completion_words()).size, completion_words().length)
})
test("three grammar forms normalize to the same requests", () => {
    for (const forms of [["make watch", "-mw", "--make-watch"], ["test components abc123", "-tp abc123", "--test-components=abc123"], ["help test", "-ht", "--help-test"], ["serve static :8080", "-ss :8080", "--serve-static=:8080"], ["node repo api", "-nra", "--node-repo-api"]]) {
        const parsed = forms.map(form => parse_cli(form.split(" ")).actions)
        assert.deepEqual(parsed[1], parsed[0]); assert.deepEqual(parsed[2], parsed[0])
    }
    assert.deepEqual(parse_cli(["test", "engi"]).actions, parse_cli(["-te"]).actions)
    assert.deepEqual(parse_cli(["--make", "-s", ":8080"]).actions.map(item => item.action), ["make", "serve"])
})
test("clusters scope modifiers, node selection remains ordered and GUI captures every remaining argument", () => {
    const parsed = parse_cli(["-mw", "-s", ":8080", "-cp", "-nra", "-g", "--disable-gpu", "--unknown-electron-flag"])
    assert.deepEqual(parsed.actions.map(item => item.action), ["make", "serve", "cloud", "node", "gui"])
    assert.equal(parsed.options.plan, false)
    assert.deepEqual(parsed.actions[2].modifiers, ["plan"])
    assert.deepEqual(parsed.electron_args, ["--disable-gpu", "--unknown-electron-flag"])
    assert.equal(parse_cli(["-p", "-c"]).options.plan, true)
    assert.deepEqual(parse_cli(["-ng", "home", "-ndr", "-ng", "pc", "-nr"]).actions.map(item => item.modifiers), [["go"], ["disable", "repo"], ["go"], ["repo"]])
    assert.deepEqual(parse_cli(["node", "go", "home", "node", "repo"]).actions, parse_cli(["-ng", "home", "-nr"]).actions)
    assert.deepEqual(parse_cli(["--gui", "--", "--kiosk"]).electron_args, ["--", "--kiosk"])
})
test("global configuration paths, scoped values and secret overrides preserve literal operands", () => {
    const parsed = parse_cli(["--serve-cert=cert file.pem", "--serve-key", "key file.pem", "-fc", "site.json", "-fe", "private.env", "--config.serve.port=9000", "--SERVER_SSH=user:a=@host:22", "--yes", "--detach", "--cli"])
    assert.equal(parsed.actions[0].values.cert, "cert file.pem")
    assert.equal(parsed.actions[0].values.key, "key file.pem")
    assert.equal(parsed.actions.length, 1)
    assert.equal(parsed.options.config, "site.json"); assert.equal(parsed.options.env, "private.env")
    assert.equal(parsed.config["serve.port"], "9000"); assert.equal(parsed.env.SERVER_SSH, "user:a=@host:22")
    assert(parsed.options.yes && parsed.options.detach && parsed.options.cli)
})
test("retired syntax, misspellings, ambiguous prefixes and misplaced words fail with exit code 2", () => {
    for (const args of [["make-host"], ["test:content"], ["deploy"], ["--make-wtach"], ["test", "c"], ["test", "content", "extra"], ["--make", "serve"], ["--make", "watch"], ["-ms"], ["--node-go"], ["--serve-cert"], ["--config.__proto__.x=true"], ["--make", "--bogus"]]) assert.throws(() => parse_cli(args), (error: any) => error instanceof Syntax_Error && error.code === 2, args.join(" "))
    assert.throws(() => parse_cli(["--make-wtach"]), /--make-watch/)
    assert.throws(() => parse_cli(["test", "conntent"]), /content/)
    assert.deepEqual(parse_cli(["build"]).actions[0], { action: "build", modifiers: [], operands: [], values: {} })
})
