import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve_config } from "../../shared/config.ts"
test("public settings validate shapes and unknown names before defaults can conceal invalid values", () => {
    for (const input of [{ owner: null }, { owner: [] }, { owner: { email: false } }, { resources: "assets" }, { pwa: { enabled: "true" } }, { deploy: { worker_name: 3 } }, { themes: "default" }, { themes: ["default", "default"] }, { font_formats: [1] }, { render: { spa_json: 1 } }, { seo: { robots: [] } }, { seo: { entity: "User" } }, { seo: { security: { expires_months: -1 } } }, { icons: [] }, { slots: { entity: 1.5 } }, { serve: { typo: true } }, { owner: { typo: "Typo" } }]) assert.throws(() => resolve_config(input), /config|serve/, JSON.stringify(input))
    const config = resolve_config({ owner: { name: "A" }, seo: { robots: { disallow: [] } }, serve: { cert: "cert.pem", key: "key.pem" }, themes: ["default"] })
    assert.equal(config.owner.name, "A"); assert.equal(config.seo.robots.ai_bots, "allow"); assert.equal(config.serve.cert, "cert.pem")
})
test("language dictionaries keep strict shapes and require a declared default", () => {
    assert.throws(() => resolve_config({ languages: { en: { save: false } } }), /string dictionaries/)
    assert.throws(() => resolve_config({ languages: { "../en": {} } }), /language ids/)
    assert.throws(() => resolve_config({ languages: { ja: {} }, default_language: "en" }), /default_language/)
    const config = resolve_config({ languages: { en: { save: "Save" }, ja: { save: "保存" } }, default_language: "ja" })
    assert.equal(config.languages.ja.save, "保存")
    assert.doesNotThrow(() => resolve_config(JSON.parse(readFileSync("config.json", "utf8"))))
})

test("missing translations warn and become visible placeholders without mutating authored settings", t => {
    const warning = t.mock.method(console, "warn", () => {})
    const input = { languages: { en: { save: "Save" }, ja: { close: "閉じる" }, fr: {} }, default_language: "ja" }
    const original = structuredClone(input)
    const config = resolve_config(input)
    assert.deepEqual(input, original)
    assert.equal(config.languages.en.save, "Save")
    assert.equal(config.languages.ja.close, "閉じる")
    assert.equal(config.languages.en.close, "[missing:en:close]")
    assert.equal(config.languages.ja.save, "[missing:ja:save]")
    assert.deepEqual(config.languages.fr, { save: "[missing:fr:save]", close: "[missing:fr:close]" })
    assert.equal(warning.mock.callCount(), 1)
    assert.match(warning.mock.calls[0].arguments[0], /Missing UI translations.*en: close.*ja: save.*fr: save, close/)
    resolve_config(config)
    assert.equal(warning.mock.callCount(), 1)
})

test("complete translations and independent resolutions stay warning free", t => {
    const warning = t.mock.method(console, "warn", () => {})
    resolve_config({ languages: { en: { save: "Save" }, ja: { save: "保存" } } })
    resolve_config({})
    assert.equal(warning.mock.callCount(), 0)
})
test("resolved sites do not share mutable default language, SEO or icon data", () => {
    const first = resolve_config({})
    first.languages.en.changed = "Changed"; first.icons.changed = "x"; first.seo.robots.disallow.push("/changed"); first.seo.brand.foreground = "red"
    const second = resolve_config({})
    assert.equal(second.languages.en.changed, undefined); assert.equal(second.icons.changed, undefined)
    assert(!second.seo.robots.disallow.includes("/changed")); assert.equal(second.seo.brand.foreground, "")
})
