import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync,writeFileSync,readFileSync,rmSync,readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { persist_new_node } from "../../../../src/action/node/new.ts"
test("parallel new-node tasks append to the catalog without losing other nodes or public settings",async()=>{
    const root=mkdtempSync(join(tmpdir(),"jazu-new-catalog-")),file=join(root,"config.json")
    writeFileSync(file,JSON.stringify({title:"Authored site",servers:[{id:"existing",roles:["repo"]}]}))
    try {
        await Promise.all(Array.from({length:8},(_,index)=>persist_new_node(file,{id:`new-${index}`,roles:[]})))
        const config=JSON.parse(readFileSync(file,"utf8"));assert.equal(config.title,"Authored site");assert.equal(config.servers.length,9)
        assert.equal(new Set(config.servers.map((node:{id:string})=>node.id)).size,9)
        await persist_new_node(file,{id:"existing",roles:["repo"],deployment:{method:"script",directory:"/opt/existing",branch:"staging",service:"jazu-existing"}})
        assert.equal(JSON.parse(readFileSync(file,"utf8")).servers.length,9)
        await assert.rejects(persist_new_node(file,{id:"existing",roles:[]}),/Duplicate node/)
        assert.deepEqual(readdirSync(root),["config.json"])
    } finally {rmSync(root,{recursive:true,force:true})}
})
