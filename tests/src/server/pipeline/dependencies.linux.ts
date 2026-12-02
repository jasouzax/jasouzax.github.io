import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, realpathSync, existsSync, mkdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { borrow_runtime_dependencies } from "../../../../src/server/pipeline/dependencies.ts"

export async function proof(): Promise<void> {
    if (process.platform !== "linux" || process.getuid?.() !== 1000 || process.env.JAZU_DISPOSABLE_PROVISION_PROOF !== "1") throw Error("An unprivileged disposable Linux proof container is required")
    const root = mkdtempSync(join(tmpdir(), "jazu-shared-dependencies-")), installation = "/opt/jazu/runtime/resources/app", step = { command: "npm", args: ["ci", "--no-audit", "--no-fund"] }
    const lock = readFileSync(join(installation, "package-lock.json"), "utf8"), manifest = JSON.parse(lock).packages[""]
    try {
        copyFileSync(join(installation, "package-lock.json"), join(root, "package-lock.json"))
        writeFileSync(join(root, "package.json"), JSON.stringify(manifest))
        assert(borrow_runtime_dependencies(root, step))
        assert.equal(realpathSync(join(root, "node_modules")), realpathSync(join(installation, "node_modules")))
        assert(borrow_runtime_dependencies(root, step), "a borrowed installation is revalidated")
        writeFileSync(join(root, "package-lock.json"), lock + "\n")
        assert(!borrow_runtime_dependencies(root, step)); assert(!existsSync(join(root, "node_modules")))
        mkdirSync(join(root, "node_modules")); writeFileSync(join(root, "node_modules/private.txt"), "retain until npm ci")
        writeFileSync(join(root, "package-lock.json"), lock)
        assert(!borrow_runtime_dependencies(root, step)); assert.equal(readFileSync(join(root, "node_modules/private.txt"), "utf8"), "retain until npm ci")
        assert.equal(readFileSync(join(installation, "package-lock.json"), "utf8"), lock)
        console.log(JSON.stringify({ immutable_lock_verified: true, exact_dependencies_shared: true, changed_lock_rejected: true, private_install_preserved: true }))
    } finally { rmSync(root, { recursive: true, force: true }) }
}
