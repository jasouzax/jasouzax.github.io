/* Packaging has a positive source allowlist and rejects dependency links outside the installed runtime. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { stage_application } from "../../../../src/action/build/native.ts"

test("native staging includes runtime code and program artifacts while excluding authored/private/generated inputs", () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-native-stage-")), source = join(root, "source"), stage = join(root, "stage")
    const put = (name: string, value = "synthetic") => { const file = join(source, name); mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, value) }
    try {
        put("package.json", '{"version":"1.2.3","dependencies":{"safe":"1.0.0"}}'); put("tsconfig.json", "{}")
        for (const file of ["src/main.ts", "shared/content/schema.ts", "engine/index.ts", "desk/main.ts", "cloud/db/migrations/0001.sql", "extension/manifest.json", "node_modules/safe/dist/main.js", "build/tool/tool.wasm"]) put(file)
        for (const file of [".env", "config.json", "content/private.xml", "dist/index.html", ".cache/provider-plan", "cloud/infra/terraform.tfvars", "cloud/infra/private.tfstate", "cloud/.dev.vars", "node_modules/safe/.env", "node_modules/safe/.npmrc", "src/server/user_data/profile", "build/tool/vendor/source.c"]) put(file, "synthetic-private-marker")
        stage_application(source, stage, 123)
        assert(existsSync(join(stage, "shared/content/schema.ts"))); assert(existsSync(join(stage, "node_modules/safe/dist/main.js"))); assert(existsSync(join(stage, "build/tool/tool.wasm")))
        for (const file of [".env", "config.json", "content", "dist", ".cache", "cloud/infra/terraform.tfvars", "cloud/infra/private.tfstate", "cloud/.dev.vars", "node_modules/safe/.env", "node_modules/safe/.npmrc", "src/server/user_data", "build/tool/vendor"]) assert(!existsSync(join(stage, file)), file)
        const manifest = JSON.parse(readFileSync(join(stage, "package.json"), "utf8")); assert.equal(manifest.main, "src/cli/bootstrap.cjs"); assert.equal(manifest.jazu_build.infra_revision, 123); assert.match(manifest.jazu_build.built_at, /^\d{4}-\d{2}-\d{2}T/)
    } finally { rmSync(root, { recursive: true, force: true }) }
})
test("a dependency junction outside node_modules cannot drag unrelated files into the executable", () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-native-link-")), source = join(root, "source"), outside = join(root, "outside")
    try {
        mkdirSync(join(source, "node_modules"), { recursive: true }); mkdirSync(outside); writeFileSync(join(outside, "private.txt"), "synthetic")
        symlinkSync(outside, join(source, "node_modules/escape"), process.platform === "win32" ? "junction" : "dir")
        assert.throws(() => stage_application(source, join(root, "stage"), 1), /symlink escapes/)
    } finally { rmSync(root, { recursive: true, force: true }) }
})
test("a source alias cannot turn private inputs inside the checkout into packaged application code",()=>{
    const root=mkdtempSync(join(tmpdir(),"jazu-native-private-alias-")),source=join(root,"source"),secret=join(source,".env.private")
    try{
        mkdirSync(join(source,"src"),{recursive:true});mkdirSync(secret);writeFileSync(join(secret,"private.txt"),"synthetic private input")
        symlinkSync(secret,join(source,"src/alias"),process.platform==="win32"?"junction":"dir")
        assert.throws(()=>stage_application(source,join(root,"stage"),1),/private runtime data/)
        assert(!existsSync(join(root,"stage/src/alias/private.txt")))
    }finally{rmSync(root,{recursive:true,force:true})}
})
