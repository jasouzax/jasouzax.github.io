import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { execFileSync } from "node:child_process"
import { load_server_config } from "../../../../src/server/config/repositories.ts"
import { enqueue } from "../../../../src/server/pipeline/queue.ts"
import { start_runner } from "../../../../src/server/pipeline/runner.ts"

test("a staging engine job is refused by the production runner before executing any source or command", async () => {
    const root=mkdtempSync(join(tmpdir(),"jazu-branch-policy-")),engine=join(root,"engine"),file=join(root,"server.json")
    mkdirSync(engine);writeFileSync(join(engine,"marker"),"production")
    execFileSync("git",["init","-q","-b","master"],{cwd:engine})
    execFileSync("git",["add","."],{cwd:engine});execFileSync("git",["-c","user.name=Test","-c","user.email=test@example.com","commit","-qm","initial"],{cwd:engine})
    writeFileSync(file,JSON.stringify({site:{project:"engine",dir:engine,branch:"master"},state_dir:"state",repos_dir:"repos"}))
    const config=load_server_config(file),job=enqueue(config.state_dir,{kind:"manual",project:"engine",ref:"refs/heads/staging",commit:"a".repeat(40)})
    const runner=start_runner(config,{engine_branch:"master",steps:{ci:[]}})
    try{
        const result=join(config.state_dir,"runs",job.id+".json")
        for(let i=0;i<100;i++){if(existsSync(result)&&JSON.parse(readFileSync(result,"utf8")).state==="failed")break;await new Promise(resolve=>setTimeout(resolve,25))}
        const record=JSON.parse(readFileSync(result,"utf8"));assert.equal(record.state,"failed");assert.match(record.message,/isolated node/);assert.deepEqual(record.steps,[])
        assert.equal(readFileSync(join(engine,"marker"),"utf8"),"production")
    }finally{runner.stop();rmSync(root,{recursive:true,force:true})}
})
