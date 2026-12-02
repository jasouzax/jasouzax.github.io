/* Synthetic public authoring fixture for real Engine/browser/PDF verification; never deployed. */
import { mkdirSync, writeFileSync } from "node:fs"
import { resolve, join } from "node:path"
import { load_config } from "../shared/config.ts"
import { build_site } from "../engine/build/build.ts"
import { serve } from "../src/action/serve/http.ts"
const root = resolve(".cache/quotation-proof-site")
mkdirSync(join(root, "content"), { recursive: true })
const config = await load_config(process.cwd())
writeFileSync(join(root, "config.json"), JSON.stringify({ ...config, base_url: "http://127.0.0.1:8129", themes: ["basic"], default_theme: "basic" }))
writeFileSync(join(root, "content/pages.xml"), '<theme name="basic"><style>body{font-family:Arial;background:#111;color:white} @media screen{.quotation{display:none!important}}</style></theme><print name="quotation" lang="*" layout="quotation" size="a4"><style>.quotation{--quotation-font:Arial}.quotation_subject{font-weight:bold}</style></print><page path="/" name="Home"><hero name="Synthetic Published Sender"><item text="public@example.net" print="true"/><item text="UNPUBLISHED CONTACT"/></hero></page><page path="/offer" name="Synthetic service" print="quotation"><hero name="Service screen"/></page><page path="/offer" name="見積の例" lang="ja" print="quotation"/>')
const result = await build_site({ root, out: join(root, "dist"), mode: "production", force: false, build_date: new Date("2026-12-03"), only_check: false })
if (result.model.diag.errors.length) throw Error("Quotation fixture build failed")
serve(join(root, "dist"), 8129)
