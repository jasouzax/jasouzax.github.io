import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync,rmSync,existsSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { with_cloud_lock } from "../../../../src/action/cloud/lock.ts"
test("cloud enrollment tasks serialize shared staging and release the workspace lock on failure",async()=>{
    const root=mkdtempSync(join(tmpdir(),"jazu-cloud-lock-")),events:string[]=[]
    try{
        await Promise.all([with_cloud_lock(root,async()=>{events.push("first-start");await new Promise(resolve=>setTimeout(resolve,30));events.push("first-end")}),with_cloud_lock(root,async()=>{events.push("second")})])
        assert.deepEqual(events,["first-start","first-end","second"])
        await assert.rejects(with_cloud_lock(root,async()=>{throw Error("synthetic failure")}),/synthetic failure/)
        assert(!existsSync(join(root,".cache/cloud-operation.lock")))
    }finally{rmSync(root,{recursive:true,force:true})}
})
