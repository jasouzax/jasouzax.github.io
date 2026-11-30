import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { execFileSync } from "node:child_process"
import { manage_node, container_args, command, type Command } from "../../../../src/action/node/update.ts"
import type { Node_Config } from "../../../../shared/nodes.ts"

function fixture() {
    const root = mkdtempSync(join(tmpdir(), "jazu-managed-")), origin = join(root, "origin"), local = join(root, "install")
    mkdirSync(origin); const git = (cwd: string, ...args: string[]) => execFileSync("git", args, {cwd, encoding:"utf8", stdio:["ignore","pipe","pipe"]}).trim()
    git(origin,"init","-b","master"); git(origin,"config","user.name","Test"); git(origin,"config","user.email","test@example.com")
    writeFileSync(join(origin,"package.json"),'{}'); writeFileSync(join(origin,".gitignore"),'.env\n.cache/\n'); writeFileSync(join(origin,"site.txt"),'first')
    git(origin,"add","."); git(origin,"commit","-m","feat: initial"); git(root,"clone",origin,local); const before=git(local,"rev-parse","HEAD")
    writeFileSync(join(origin,"site.txt"),'second'); git(origin,"commit","-am","feat: update"); const after=git(origin,"rev-parse","HEAD")
    writeFileSync(join(local,".env"),'SYNTHETIC_VALUE=preserve\n')
    const node: Node_Config = {id:"personal",roles:["repo","pipeline"],deployment:{method:"script",directory:"/managed/install",branch:"master",service:"jazu-node"}}
    return {root,origin,local,before,after,node,git,close(){rmSync(root,{recursive:true,force:true})}}
}
function runner(f: ReturnType<typeof fixture>, fail_build = false) {
    const calls: string[][] = []; let active = true, failed = false
    const run: Command = async(file,args,cwd) => {
        calls.push([file,...args])
        if(file === "git") return command(file,args,cwd)
        if(file === "systemctl" && args.includes("show")) return "loaded"
        if(file === "systemctl" && args.includes("is-active")) return active ? "active" : "inactive"
        if(file === "sudo") { if(args.includes("stop"))active=false; if(args.includes("restart"))active=true; return "" }
        if(file === "npm") { if(fail_build && !failed && args[0] === "run") {failed=true;throw Error("synthetic build failure")};return "" }
        throw Error(`Unexpected command ${file}`)
    }
    return {calls,run}
}
test("script update fast-forwards real Git, builds before restarting, and preserves private host files", async() => {
    const f=fixture(), h=runner(f)
    try {
        const result=await manage_node({node:f.node,operation:"update"},h.run,{directory:f.local,minimum_mib:0,wait:async()=>{}})
        assert.equal(result.commit,f.after);assert.equal(result.active,true);assert.equal(result.updated,true)
        assert.equal(readFileSync(join(f.local,".env"),"utf8"),'SYNTHETIC_VALUE=preserve\n')
        assert(h.calls.findIndex(c=>c.includes("stop")) < h.calls.findIndex(c=>c[0]==="npm"))
        assert(!existsSync(join(f.local,".git/jazu-update.lock")))
    } finally {f.close()}
})
test("a failed build restores the previous commit, dependencies and service", async() => {
    const f=fixture(),h=runner(f,true)
    try {
        await assert.rejects(manage_node({node:f.node,operation:"update"},h.run,{directory:f.local,minimum_mib:0,wait:async()=>{}}),/previous application retained or restored/)
        assert.equal(f.git(f.local,"rev-parse","HEAD"),f.before);assert.equal(readFileSync(join(f.local,"site.txt"),"utf8"),"first")
        assert.equal(h.calls.filter(c=>c[0]==="npm"&&c[1]==="ci").length,2);assert(h.calls.at(-1)?.includes("restart"))
    } finally {f.close()}
})
test("tracked edits, low storage and another updater fail before service changes",async()=>{
    const f=fixture(),h=runner(f)
    try{
        writeFileSync(join(f.local,"site.txt"),"my edits")
        await assert.rejects(manage_node({node:f.node,operation:"update"},h.run,{directory:f.local,minimum_mib:0}),/tracked edits/)
        f.git(f.local,"restore","site.txt")
        await assert.rejects(manage_node({node:f.node,operation:"update"},h.run,{directory:f.local,minimum_mib:Number.MAX_SAFE_INTEGER}),/MiB free/)
        writeFileSync(join(f.local,".git/jazu-update.lock"),"")
        await assert.rejects(manage_node({node:f.node,operation:"update"},h.run,{directory:f.local,minimum_mib:0}),/Another update/)
        assert(!h.calls.some(c=>c[0]==="sudo"||c.includes("fetch")))
    }finally{f.close()}
})
test("staging container has bounded resources, isolated volumes and scoped environment names",()=>{
    const node:Node_Config={id:"staging",roles:["api"],serve:{port:8080,static:true},deployment:{method:"container",directory:"/srv/staging",branch:"staging",container:"jazu-staging",ports:["127.0.0.1:8789:8790"]}}
    const args=container_args(node,"jazu:abcdef",{SERVER_AGENT_SECRET:"synthetic",CLOUDFLARE_API_TOKEN:"must-not-pass"}),serialized=JSON.stringify(args)
    assert(args.includes("type=volume,src=jazu-staging-site-abcdef,dst=/site"));assert(args.includes("type=volume,src=jazu-staging-state,dst=/site/.server"))
    for(const forbidden of ["type=bind","docker.sock","--privileged","--network=host","must-not-pass","CLOUDFLARE_API_TOKEN","synthetic"])assert(!serialized.includes(forbidden))
    assert(args.includes("SERVER_AGENT_SECRET"));assert(args.includes("--memory"));assert(args.includes("--cpus"))
})
