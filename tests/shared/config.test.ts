import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve_config } from "../../shared/config.ts"
test("public settings validate shapes and unknown names before defaults can conceal invalid values", () => {
    for (const input of [{ owner: null }, { owner: [] }, { owner: { email: false } }, { resources: "assets" }, { pwa: { enabled: "true" } }, { deploy: { worker_name: 3 } }, { themes: "default" }, { themes: ["default", "default"] }, { font_formats: [1] }, { render: { spa_json: 1 } }, { seo: { robots: [] } }, { seo: { entity: "User" } }, { seo: { security: { expires_months: -1 } } }, { icons: [] }, { slots: { entity: 1.5 } }, { serve: { typo: true } }, { owner: { typo: "Typo" } }]) assert.throws(() => resolve_config(input), /config|serve/, JSON.stringify(input))
    const config = resolve_config({ owner: { name: "A" }, seo: { robots: { disallow: [] } }, serve: { cert: "cert.pem", key: "key.pem" }, themes: ["default"] })
    assert.equal(config.owner.name, "A"); assert.equal(config.seo.robots.ai_bots, "allow"); assert.equal(config.serve.cert, "cert.pem")
})
test("all configured languages have the same UI keys and the default is declared", () => {
    assert.throws(() => resolve_config({ languages: { en: { save: "Save" }, ja: {} } }), /missing UI translations.*ja: save/)
    assert.throws(() => resolve_config({ languages: { en: { save: "Save" }, ja: { save: "保存", close: "閉じる" } } }), /en: close/)
    assert.throws(() => resolve_config({ languages: { en: { save: false } } }), /string dictionaries/)
    assert.throws(() => resolve_config({ languages: { "../en": {} } }), /language ids/)
    assert.throws(() => resolve_config({ languages: { ja: {} }, default_language: "en" }), /default_language/)
    const config = resolve_config({ languages: { en: { save: "Save" }, ja: { save: "保存" } }, default_language: "ja" })
    assert.equal(config.languages.ja.save, "保存")
    assert.doesNotThrow(() => resolve_config(JSON.parse(readFileSync("config.json", "utf8"))))
})
test("resolved sites do not share mutable default language, SEO or icon data", () => {
    const first = resolve_config({})
    first.languages.en.changed = "Changed"; first.icons.changed = "x"; first.seo.robots.disallow.push("/changed"); first.seo.brand.foreground = "red"
    const second = resolve_config({})
    assert.equal(second.languages.en.changed, undefined); assert.equal(second.icons.changed, undefined)
    assert(!second.seo.robots.disallow.includes("/changed")); assert.equal(second.seo.brand.foreground, "")
})
