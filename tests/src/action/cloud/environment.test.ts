import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync,writeFileSync,rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { refresh_cloud_environment } from "../../../../src/action/cloud/environment.ts"
test("queued cloud operations read newly generated values without replacing overrides or loading undeclared secrets",()=>{
    const root=mkdtempSync(join(tmpdir(),"jazu-cloud-environment-")),file=join(root,"private.env"),environment:NodeJS.ProcessEnv={CLOUDFLARE_API_TOKEN:"synthetic-override"}
    try{
        writeFileSync(file,"CLOUDFLARE_API_TOKEN=synthetic-file\nSERVER_TUNNEL_TOKEN_HOME=synthetic-tunnel\nSERVER_SSH_HOME=synthetic-access\nUNDECLARED_PRIVATE=excluded\n")
        refresh_cloud_environment(file,environment)
        assert.equal(environment.CLOUDFLARE_API_TOKEN,"synthetic-override");assert.equal(environment.SERVER_TUNNEL_TOKEN_HOME,"synthetic-tunnel");assert.equal(environment.SERVER_SSH_HOME,"synthetic-access");assert.equal(environment.UNDECLARED_PRIVATE,undefined)
    }finally{rmSync(root,{recursive:true,force:true})}
})
