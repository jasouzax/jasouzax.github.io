import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { child_environment } from "../../../../src/server/pipeline/process.ts"
import type { Server_Config } from "../../../../src/server/config/repositories.ts"

test("packaged pipeline commands stay in Node mode without inheriting private environment", () => {
    const root=mkdtempSync(join(tmpdir(),"jazu-pipeline-env-"))
    const descriptor=Object.getOwnPropertyDescriptor(process.versions,"electron")
    try {
        Object.defineProperty(process.versions,"electron",{value:"test",configurable:true})
        const env=child_environment({state_dir:root} as Server_Config)
        assert.equal(env.ELECTRON_RUN_AS_NODE,"1")
        assert.equal(env.SERVER_SSH,undefined)
        assert.equal(env.CLOUDFLARE_API_TOKEN,undefined)
    } finally {
        if(descriptor)Object.defineProperty(process.versions,"electron",descriptor)
        else Reflect.deleteProperty(process.versions,"electron")
        rmSync(root,{recursive:true,force:true})
    }
})
