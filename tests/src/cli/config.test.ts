/* Public/private discovery is independent, overrides are ephemeral and action environments never inherit unrelated secrets. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { parse_cli } from "../../../src/cli/parse.ts"
import { load_cli_config, action_environment, with_environment } from "../../../src/cli/config.ts"
import { apply_overrides } from "../../../shared/config.ts"
import { request_flags } from "../../../src/cli/run.ts"

function fixture() {
    const base = mkdtempSync(join(tmpdir(), "jazu-config-")), root = join(base, "site"), home = join(base, "home"), fallback = join(home, ".config/jazu")
    mkdirSync(root); mkdirSync(fallback, { recursive: true })
    const put = (file: string, text: string) => writeFileSync(file, text)
    const config = (name: string) => JSON.stringify({ site_name: name, base_url: "https://example.com" })
    return { root, home, fallback, put, config, close: () => rmSync(base, { recursive: true, force: true }) }
}
test("node loads a stale private site dictionary with warnings and leaves its file unchanged", async t => {
    const f = fixture(), warning = t.mock.method(console, "warn", () => {})
    try {
        const file = join(f.root, "node-site.json")
        const raw = JSON.stringify({ base_url: "http://localhost:8080", languages: { en: { process_gone: "No process" }, ja: { rireki_title: "履歴書" } } })
        f.put(file, raw)
        const loaded = await load_cli_config(parse_cli(["node", "--config", file]), f.root, f.home)
        assert.equal(loaded.settings.languages.en.rireki_title, "[missing:en:rireki_title]")
        assert.equal(loaded.settings.languages.ja.process_gone, "[missing:ja:process_gone]")
        assert.equal(readFileSync(file, "utf8"), raw)
        assert.equal(warning.mock.callCount(), 1)
    } finally { f.close() }
})

test("file precedence applies independently and explicit files do not relocate authored content", async () => {
    const f = fixture()
    try {
        f.put(join(f.fallback, "config.json"), f.config("fallback")); f.put(join(f.fallback, ".env"), 'ORIGIN_HMAC_SECRET="synthetic fallback"')
        let loaded = await load_cli_config(parse_cli(["serve", "static"]), f.root, f.home)
        assert.equal(loaded.settings.site_name, "fallback"); assert.equal(loaded.private_values.ORIGIN_HMAC_SECRET, "synthetic fallback"); assert.equal(loaded.root, f.root)
        f.put(join(f.root, "config.json"), f.config("local"))
        f.put(join(f.root, "custom.json"), f.config("selected")); f.put(join(f.root, "selected.env"), 'ORIGIN_HMAC_SECRET="a:@# = b"')
        loaded = await load_cli_config(parse_cli(["--serve-static", "-fc", "custom.json"]), f.root, f.home)
        assert.equal(loaded.settings.site_name, "selected"); assert.equal(loaded.env_file, join(f.fallback, ".env"))
        loaded = await load_cli_config(parse_cli(["--serve-static", "-fe", "selected.env", "--config.serve.port=9000", "--config.site_name=Override"]), f.root, f.home)
        assert.equal(loaded.config_file, join(f.root, "config.json")); assert.equal(loaded.settings.site_name, "Override")
        assert.equal((loaded.settings as any).serve.port, 9000); assert.equal(loaded.private_values.ORIGIN_HMAC_SECRET, "a:@# = b")
        assert.equal(readFileSync(join(f.root, "config.json"), "utf8"), f.config("local"))
        await assert.rejects(load_cli_config(parse_cli(["make", "--config", "missing.json"]), f.root, f.home), /selected config.json/)
    } finally { f.close() }
})
test("GUI-only and help runs do not read private files and receive no provider or SSH credentials", async () => {
    const f = fixture()
    try {
        f.put(join(f.root, ".env"), "CLOUDFLARE_API_TOKEN=synthetic-file-token\nSERVER_SSH_HOME=synthetic-ssh")
        const loaded = await load_cli_config(parse_cli(["gui"]), f.root, f.home)
        assert.deepEqual(loaded.private_values, {}); assert.equal(loaded.env_file, undefined)
        const env = action_environment("gui", loaded, { CLOUDFLARE_API_TOKEN: "synthetic-override" }, { PATH: "bin", LC_ALL: "C", CLOUDFLARE_API_TOKEN: "synthetic-shell", SERVER_SSH_HOME: "synthetic-ssh", NODE_OPTIONS: "--inspect" })
        assert.equal(env.PATH, "bin"); assert.equal(env.LC_ALL, "C")
        for (const key of ["CLOUDFLARE_API_TOKEN", "SERVER_SSH_HOME", "NODE_OPTIONS"]) assert.equal(env[key], undefined)
        const session = { I3SOCK: "/tmp/i3.sock", SWAYSOCK: "/tmp/sway.sock", HYPRLAND_INSTANCE_SIGNATURE: "synthetic-hyprland", XDG_SESSION_TYPE: "wayland" }
        const graphical = action_environment("gui", loaded, {}, { ...session, CLOUDFLARE_API_TOKEN: "synthetic-private" })
        for (const [key, value] of Object.entries(session)) assert.equal(graphical[key], value)
        assert.equal(graphical.CLOUDFLARE_API_TOKEN, undefined)
        f.put(join(f.root, "config.json"), "not JSON")
        await load_cli_config(parse_cli(["help"]), f.root, f.home)
    } finally { f.close() }
})
test("declared secret precedence is override then shell then file; unrelated role secrets stay isolated", async () => {
    const f = fixture()
    try {
        f.put(join(f.root, "config.json"), f.config("site")); f.put(join(f.root, ".env"), "CLOUDFLARE_API_TOKEN=synthetic-file\nSERVER_SSH_HOME=synthetic-ssh\nTF_VAR_region=synthetic-region")
        const loaded = await load_cli_config(parse_cli(["cloud"]), f.root, f.home)
        assert.equal(action_environment("cloud", loaded, {}, {}).CLOUDFLARE_API_TOKEN, "synthetic-file")
        assert.equal(action_environment("cloud", loaded, {}, { CLOUDFLARE_API_TOKEN: "synthetic-shell" }).CLOUDFLARE_API_TOKEN, "synthetic-shell")
        const cloud = action_environment("cloud", loaded, { CLOUDFLARE_API_TOKEN: "synthetic-override" }, { CLOUDFLARE_API_TOKEN: "synthetic-shell" })
        assert.equal(cloud.CLOUDFLARE_API_TOKEN, "synthetic-override"); assert.equal(cloud.SERVER_SSH_HOME, "synthetic-ssh"); assert.equal(cloud.TF_VAR_region, "synthetic-region")
        assert.equal(action_environment("node", loaded, {}, {}).SERVER_SSH_HOME, "synthetic-ssh")
    } finally { f.close() }
})
test("environment scopes restore the caller on failure and overrides reject prototype paths", async () => {
    const saved = process.env.JAZU_TEST_CONFIGURATION
    await assert.rejects(with_environment({ JAZU_TEST_CONFIGURATION: "scoped" }, async () => { assert.equal(process.env.JAZU_TEST_CONFIGURATION, "scoped"); throw new Error("expected") }), /expected/)
    assert.equal(process.env.JAZU_TEST_CONFIGURATION, saved)
    assert.throws(() => apply_overrides({}, { "__proto__.polluted": "true" }), /Invalid configuration/)
    assert.equal(({} as any).polluted, undefined)
})
test("explicit serve modifiers and address override public defaults without flattening unrelated settings", async () => {
    const f = fixture()
    try {
        f.put(join(f.root, "config.json"), JSON.stringify({ base_url: "https://example.com", serve: { host: "127.0.0.1", port: 8000, static: false, cert: "default.pem" } }))
        const invocation = parse_cli(["--serve-static", "--serve-cert=selected.pem", "--serve", ":9000", "--config.other.port=1234"])
        const loaded = await load_cli_config(invocation, f.root, f.home), flags = request_flags(invocation.actions[0], invocation, loaded)
        assert.equal(flags.static, true); assert.equal(flags.cert, "selected.pem"); assert.equal(flags.port, "9000"); assert.equal(flags.host, "0.0.0.0")
    } finally { f.close() }
})
