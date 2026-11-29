/* Container contexts work from packaged metadata, contain no authored inputs and install platform dependencies inside Docker. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { prepare_container } from "../../../../src/action/build/container.ts"
test("container build prepares a source-only context using the embedded public revision without a checkout or node_modules", () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-container-context-")), source = join(root, "installed"), directory = join(root, "output")
    const put = (name: string, value = "synthetic-private") => { const file = join(source, name); mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, value) }
    try {
        mkdirSync(directory)
        put("package.json", '{"version":"1.0.0","dependencies":{},"jazu_build":{"infra_revision":140}}'); put("package-lock.json", '{"lockfileVersion":3}'); put("tsconfig.json", "{}")
        put("Dockerfile", 'ENTRYPOINT ["/opt/jazu/jazu"]'); put(".dockerignore", "content\n.env*\n"); put("src/main.ts", "export {}")
        put("content/private.xml"); put(".env"); put("config.json"); put("dist/private.html"); put("cloud/infra/secret.tfvars"); put("build/tool/tool.wasm", "public-runtime")
        const { context, args } = prepare_container(source, directory)
        assert(args.includes("JAZU_INFRA_REVISION=140")); assert.equal(args[args.indexOf("--tag") + 1], "jazu"); assert.match(args[args.indexOf("--platform") + 1], /^linux\/(amd64|arm64)$/)
        assert.equal(args.at(-1), context); assert.equal(readFileSync(join(context, "build/tool/tool.wasm"), "utf8"), "public-runtime")
        assert(existsSync(join(context, "package-lock.json"))); assert(existsSync(join(context, "Dockerfile")))
        for (const name of [".env", "config.json", "content", "dist", "node_modules", "cloud/infra/secret.tfvars"]) assert(!existsSync(join(context, name)), name)
    } finally { rmSync(root, { recursive: true, force: true }) }
})
