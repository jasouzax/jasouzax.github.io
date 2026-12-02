import { test } from "node:test"
import assert from "node:assert/strict"
import ssh2 from "ssh2"
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fingerprint } from "../../../../src/action/node/ssh.ts"
import { node_command } from "../../../../src/action/node.ts"

for (const remove of [false,true]) for (const fail of [false,true]) test(`remote role ${remove?"removal":"addition"} ${fail?"preserves the controller config on failure":"persists roles after a successful update"}`,async()=>{
    const root=mkdtempSync(join(tmpdir(),"jazu-role-edit-")),keys=ssh2.utils.generateKeyPairSync("ed25519"),parsed=ssh2.utils.parseKey(keys.private)
    if(parsed instanceof Error||Array.isArray(parsed))throw Error("fixture key")
    const server=new ssh2.Server({hostKeys:[keys.private]},client=>{
        client.on("error",()=>{});client.on("authentication",context=>context.accept())
        client.on("ready",()=>client.on("session",accept=>accept().on("exec",accept=>{
            const stream=accept();let program=""
            stream.on("data",(bytes:Buffer)=>{program+=bytes.toString()});stream.on("end",()=>{
                assert(!program.includes("never-send-this-password"))
                const match=/const result=await manage_node\((.+)\); console\.log/.exec(program);assert(match)
                const request=JSON.parse(match[1]);assert.equal(request.operation,"update");assert.deepEqual(request.node.roles,remove?["api"]:["repo","api"])
                stream.write(JSON.stringify(fail?{error:"synthetic remote failure"}:{result:{id:"personal",method:"script",branch:"master",commit:"a".repeat(40),roles:request.node.roles,version:"0.12.0",active:true,available_mib:5000,updated:true}}));stream.exit(0);stream.end()
            })
        })))
    })
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve))
    const previous=process.env.SERVER_SSH,port=(server.address() as {port:number}).port,file=join(root,"config.json")
    process.env.SERVER_SSH=`user:never-send-this-password@127.0.0.1:${port}`
    const source=JSON.stringify({servers:[{id:"personal",roles:remove?["repo","api"]:["repo"],deployment:{method:"script",directory:"/srv/master",branch:"master",service:"jazu-node",ssh_fingerprint:fingerprint(parsed.getPublicSSH())}}]})
    writeFileSync(file,source)
    try{
        const operation=node_command(root,{node_selected:"true",node_target:"personal",config_file:file},remove?["disable","repo"]:["api"])
        if(fail){await assert.rejects(operation,/synthetic remote failure/);assert.equal(readFileSync(file,"utf8"),source)}
        else{await operation;assert.deepEqual(JSON.parse(readFileSync(file,"utf8")).servers[0].roles,remove?["api"]:["repo","api"])}
    }finally{if(previous===undefined)delete process.env.SERVER_SSH;else process.env.SERVER_SSH=previous;await new Promise<void>(resolve=>server.close(()=>resolve()));rmSync(root,{recursive:true,force:true})}
})
