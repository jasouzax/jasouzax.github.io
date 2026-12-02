import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync,mkdirSync,writeFileSync,rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { fileURLToPath } from "node:url"
import { load_server_config } from "../../../../src/server/config/repositories.ts"
import { fresh_catalog } from "../../../../src/server/pipeline/job_process.ts"
test("a node's authored project catalog remains separate from its engine checkout in fresh workers",async()=>{
    const root=mkdtempSync(join(tmpdir(),"jazu-node-catalog-")),engine=join(root,"engine"),site=join(root,"site"),file=join(root,"server.json")
    mkdirSync(join(engine,"content"),{recursive:true});mkdirSync(join(site,"content"),{recursive:true})
    writeFileSync(join(engine,"content/projects.xml"),'<project id="engine-only" name="Engine" date="Dec 2026" repo="git.example/engine"/>')
    writeFileSync(join(site,"content/projects.xml"),'<project id="authored" name="Authored" date="Dec 2026" repo="npm:authored,git:git.example/authored,git:codeberg.org/team/authored"/>')
    writeFileSync(file,JSON.stringify({site:{project:"jazu",dir:engine,branch:"staging"},catalog_dir:site}))
    try{
        const config=load_server_config(file);assert(config.projects.authored);assert(!config.projects["engine-only"])
        assert.deepEqual(config.projects.authored.upstream, { remote: "https://git.example/authored", branch: "master", alternatives: ["https://codeberg.org/team/authored"] })
        const fresh=await fresh_catalog(config,{directory:fileURLToPath(new URL("../../../../",import.meta.url))})
        assert(fresh.projects.authored);assert(!fresh.projects["engine-only"]);assert.equal(fresh.catalog_dir,site)
    }finally{rmSync(root,{recursive:true,force:true})}
})
