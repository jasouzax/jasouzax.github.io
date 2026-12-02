import { once } from "node:events"
import { personal_server } from "../../../../src/server/repo/index.ts"
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync, existsSync, lstatSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { execFileSync } from "node:child_process"
import { pathToFileURL } from "node:url"
import { manage_node, container_args, bootstrap_program, command, type Command } from "../../../../src/action/node/update.ts"
import type { Node_Config } from "../../../../shared/nodes.ts"

function fixture() {
    const root = mkdtempSync(join(tmpdir(), "jazu-managed-")), origin = join(root, "origin"), local = join(root, "install")
    mkdirSync(origin); const git = (cwd: string, ...args: string[]) => execFileSync("git", args, {cwd, encoding:"utf8", stdio:["ignore","pipe","pipe"]}).trim()
    git(origin,"init","-b","master"); git(origin,"config","user.name","Test"); git(origin,"config","user.email","test@example.com")
    writeFileSync(join(origin,"config.json"),'{"servers":[]}'); writeFileSync(join(origin,"package.json"),'{}'); writeFileSync(join(origin,".gitignore"),'.env\n.cache/\n'); writeFileSync(join(origin,"site.txt"),'first')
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
        assert.deepEqual(JSON.parse(readFileSync(join(f.local,".server/node-site.json"),"utf8")).servers[0].roles,f.node.roles)
        assert(h.calls.findIndex(c=>c.includes("stop")) < h.calls.findIndex(c=>c[0]==="npm"))
        assert(!existsSync(join(f.local,".git/jazu-update.lock")))
    } finally {f.close()}
})
for (const init of ["systemd","openrc","runit"] as const) test(`${init} updates keep an authored site separate from its source checkout`,async()=>{
    const f=fixture(),site=join(f.root,"authored"),calls:string[][]=[];let active=true
    mkdirSync(join(site,".server"),{recursive:true});mkdirSync(join(site,"content"));writeFileSync(join(site,"content","page.md"),"authored content")
    writeFileSync(join(site,"config.json"),JSON.stringify({servers:[],title:"authored site"}))
    const node={...f.node,deployment:{...f.node.deployment!,init,site_directory:site.replace(/^[A-Za-z]:/,"").replace(/\\/g,"/")}}
    const run:Command=async(file,args,cwd)=>{
        calls.push([file,...args])
        if(file==="git")return command(file,args,cwd)
        if(file==="npm"||file==="node")return ""
        const command_args=file==="sudo"?args.slice(1):[file,...args]
        if(command_args.includes("show"))return "loaded"
        if(command_args.includes("is-active"))return active?"active":"inactive"
        if(command_args.includes("status")){if(!active)throw Error("inactive");return init==="runit"?"run: fixture":"started"}
        if(command_args.includes("stop")||command_args.includes("down"))active=false
        if(command_args.includes("restart"))active=true
        return ""
    }
    try {
        const result=await manage_node({node,operation:"update"},run,{directory:f.local,minimum_mib:0,wait:async()=>{}})
        assert(result.active);assert.equal(result.commit,f.after)
        assert.equal(JSON.parse(readFileSync(join(site,".server/node-site.json"),"utf8")).title,"authored site")
        assert.equal(readFileSync(join(site,"content/page.md"),"utf8"),"authored content")
        assert(!calls.some(call=>call[0]==="docker"))
        assert(calls.some(call=>call[0]==="node"&&call.includes("make")&&call.includes(join(site,".server/node-site.json"))))
        assert.equal(f.git(f.local,"status","--porcelain","--untracked-files=no"),"")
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
test("renaming a script node replaces its existing installation without duplicating roles", async() => {
    const f=fixture(),h=runner(f)
    try {
        const other={id:"staging",roles:["api"]}
        writeFileSync(join(f.origin,"config.json"),JSON.stringify({servers:[f.node,other]}))
        f.git(f.origin,"commit","-am","feat: configure installations")
        const home={...f.node,id:"home"}
        await manage_node({node:home,operation:"update"},h.run,{directory:f.local,minimum_mib:0,wait:async()=>{}})
        assert.deepEqual(JSON.parse(readFileSync(join(f.local,".server/node-site.json"),"utf8")).servers,[home,other])
        assert.equal(JSON.parse(readFileSync(join(f.local,"config.json"),"utf8")).servers[0].id,"personal")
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
    const args=container_args(node,"jazu:abcdef",{SERVER_AGENT_SECRET:"synthetic",SERVER_SSH:"must-not-pass",CLOUDFLARE_API_TOKEN:"not-for-api"}),serialized=JSON.stringify(args)
    assert(args.includes("type=volume,src=jazu-staging-site-abcdef,dst=/site"));assert(args.includes("type=volume,src=jazu-staging-state,dst=/site/code/.server"))
    for(const forbidden of ["type=bind","docker.sock","--privileged","--network=host","must-not-pass","SERVER_SSH","CLOUDFLARE_API_TOKEN","not-for-api","synthetic"])assert(!serialized.includes(forbidden))
    assert(args.includes("SERVER_AGENT_SECRET"));assert.equal(args[args.indexOf("--memory")+1],"2g");assert(args.includes("--cpus"))
})

test("container bootstrap creates a real Git checkout, preserves state and keeps runtime config out of tracked files",()=>{
    const f=fixture()
    try{
        writeFileSync(join(f.origin,"config.json"),JSON.stringify({base_url:"https://production.example",servers:[]}))
        writeFileSync(join(f.origin,"engine.mjs"),'import {value} from "node-bootstrap-fixture";export default value;')
        mkdirSync(join(f.origin,"build"));writeFileSync(join(f.origin,"build/status.wasms.md"),"tracked program status")
        f.git(f.origin,"add",".");f.git(f.origin,"commit","-m","feat: public config")
        const bundle=join(f.root,"source.bundle");f.git(f.origin,"bundle","create",bundle,"refs/heads/master")
        const site=join(f.root,"site"),programs=join(f.root,"programs"),modules=join(f.root,"installed-modules");mkdirSync(join(site,".server"),{recursive:true});mkdirSync(programs)
        mkdirSync(join(modules,"node-bootstrap-fixture"),{recursive:true})
        writeFileSync(join(modules,"node-bootstrap-fixture/package.json"),JSON.stringify({name:"node-bootstrap-fixture",type:"module",exports:"./index.js"}))
        writeFileSync(join(modules,"node-bootstrap-fixture/index.js"),'export const value="runtime-linked";')
        writeFileSync(join(site,".server/keep"),"persistent");writeFileSync(join(programs,"public.wasm"),"fixture")
        mkdirSync(join(programs,"busybox"));writeFileSync(join(programs,"busybox/busybox.wasm"),"packaged program")
        const node:Node_Config={id:"staging",roles:["repo","pipeline"],serve:{static:true},deployment:{method:"container",directory:"/managed/staging",branch:"master",container:"jazu-staging",origin:"https://staging.example"}}
        execFileSync(process.execPath,["--input-type=module","-e",bootstrap_program(node,"https://example.com/public.git",{root:site,bundle,checkout:join(f.root,"clone"),programs,modules})],{stdio:"pipe"})
        assert.equal(execFileSync(process.execPath,["--input-type=module","-e",`import value from ${JSON.stringify(pathToFileURL(join(site,"engine.mjs")).href)};console.log(value)`],{encoding:"utf8"}).trim(),"runtime-linked")
        assert.equal(f.git(site,"status","--porcelain","--untracked-files=no"),"")
        assert.equal(JSON.parse(readFileSync(join(site,"config.json"),"utf8")).base_url,"https://production.example")
        assert.equal(JSON.parse(readFileSync(join(site,".server/node-site.json"),"utf8")).base_url,"https://staging.example")
        assert.equal(readFileSync(join(site,".server/keep"),"utf8"),"persistent");assert(!existsSync(join(site,".env")))
        assert.equal(readFileSync(join(site,"build/public.wasm"),"utf8"),"fixture")
        assert.equal(readFileSync(join(site,"build/status.wasms.md"),"utf8"),"tracked program status")
        assert.equal(readFileSync(join(site,"build/busybox/busybox.wasm"),"utf8"),"packaged program")
        assert.equal(lstatSync(join(site,"build/busybox")).isSymbolicLink(),true)
    }finally{f.close()}
})
test("new container bootstrap keeps authored content and state separate from its clean source checkout",()=>{
    const f=fixture(),code=join(f.root,"code"),site=join(f.root,"authored"),modules=join(f.root,"modules"),programs=join(f.root,"programs"),config=join(f.root,"node-site.json")
    try{
        const bundle=join(f.root,"source.bundle");f.git(f.origin,"bundle","create",bundle,"refs/heads/master")
        mkdirSync(modules);mkdirSync(programs);mkdirSync(join(site,".server"),{recursive:true});writeFileSync(join(site,".server/keep"),"persistent")
        writeFileSync(config,JSON.stringify({title:"Authored site",servers:[]}))
        const node:Node_Config={id:"home",roles:["api"],deployment:{method:"container",directory:"/opt/jazu/nodes/home/code",site_directory:"/opt/jazu/nodes/home/site",branch:"master",container:"jazu-home"}}
        execFileSync(process.execPath,["--input-type=module","-e",bootstrap_program(node,"https://example.invalid/source.git",{root:code,site,config,bundle,checkout:join(f.root,"clone"),programs,modules})],{stdio:"pipe"})
        assert.equal(JSON.parse(readFileSync(join(site,".server/node-site.json"),"utf8")).title,"Authored site")
        assert.equal(readFileSync(join(site,".server/keep"),"utf8"),"persistent")
        assert.equal(f.git(code,"status","--porcelain","--untracked-files=no"),"")
        const args=container_args(node,"jazu:synthetic")
        assert(args.includes("type=volume,src=jazu-home-state,dst=/site/site/.server"));assert.equal(args[args.indexOf("--workdir")+1],"/site/site")
        assert(args.includes("--config=/site/site/.server/node-site.json"))
    }finally{f.close()}
})
function container_fixture(f:ReturnType<typeof fixture>,failure:"build"|"health"|undefined){
    for(const name of ["src","shared","engine","desk","cloud","extension"]){mkdirSync(join(f.origin,name));writeFileSync(join(f.origin,name,"entry.ts"),"export {}")}
    for(const name of ["package-lock.json","tsconfig.json","Dockerfile",".dockerignore"])writeFileSync(join(f.origin,name),"fixture")
    f.git(f.origin,"add",".");f.git(f.origin,"commit","-m","feat: container context")
    f.git(f.local,"config",`url.${f.origin.replace(/\\/g,"/")}.insteadOf`,"https://example.test/repo.git");f.git(f.local,"remote","set-url","origin","https://example.test/repo.git")
    const node:Node_Config={id:"staging",roles:["api"],deployment:{method:"container",directory:"/managed/staging",branch:"master",container:"jazu-staging"}}
    const containers=new Map<string,{image:string,running:boolean}>([["jazu-staging",{image:"old",running:true}]]),calls:string[][]=[]
    const run:Command=async(file,args,cwd)=>{
        calls.push([file,...args]);if(file==="git")return command(file,args,cwd)
        assert.equal(file,"docker")
        const last=args.at(-1)!
        if(args[0]==="version")return "1"
        if(args[0]==="info")return "true"
        if(args[0]==="build"){if(failure==="build")throw Error("build failed");return ""}
        if(args[0]==="inspect"){const entry=containers.get(last);if(!entry)throw Error("not found");return args.includes("{{.State.Running}}")?String(entry.running):entry.image}
        if(args[0]==="create"){containers.set(args[args.indexOf("--name")+1],{image:"new",running:false});return "created"}
        if(args[0]==="cp")return ""
        if(args[0]==="stop"){containers.get(last)!.running=false;return ""}
        if(args[0]==="rename"){const entry=containers.get(args[1])!;assert(entry);containers.delete(args[1]);containers.set(args[2],entry);return ""}
        if(args[0]==="rm"){containers.delete(last);return ""}
        if(args[0]==="start"){const entry=containers.get(last)!;assert(entry);entry.running=!(failure==="health"&&entry.image==="new"&&last==="jazu-staging");return ""}
        throw Error("Unexpected Docker operation")
    }
    return{node,containers,calls,run}
}
for(const failure of [undefined,"build","health"] as const)test(`container lifecycle ${failure??"success"} retains the prior image until replacement is healthy`,async()=>{
    const f=fixture(),h=container_fixture(f,failure),saved={agent:process.env.SERVER_AGENT_SECRET,origin:process.env.ORIGIN_HMAC_SECRET}
    process.env.SERVER_AGENT_SECRET="a".repeat(40);process.env.ORIGIN_HMAC_SECRET="b".repeat(40)
    try{
        const operation=manage_node({node:h.node,operation:"update"},h.run,{directory:f.local,minimum_mib:0,wait:async()=>{}})
        if(failure){await assert.rejects(operation,/previous application retained or restored/);assert.equal(h.containers.get("jazu-staging")?.image,"old");assert.equal(h.containers.get("jazu-staging")?.running,true);assert.equal(f.git(f.local,"rev-parse","HEAD"),f.before)}
        else{assert.equal((await operation).active,true);assert.equal(h.containers.get("jazu-staging")?.image,"new")}
        if(failure==="build")assert(!h.calls.some(call=>call[1]==="stop"));if(failure==="health")assert(h.calls.some(call=>call[1]==="stop"))
        assert.equal(readFileSync(join(f.local,".env"),"utf8"),"SYNTHETIC_VALUE=preserve\n")
    }finally{if(saved.agent===undefined)delete process.env.SERVER_AGENT_SECRET;else process.env.SERVER_AGENT_SECRET=saved.agent;if(saved.origin===undefined)delete process.env.ORIGIN_HMAC_SECRET;else process.env.ORIGIN_HMAC_SECRET=saved.origin;f.close()}
})

test("exhausted container storage retains the old application without rewriting the public checkout",async()=>{
    const f=fixture(),h=container_fixture(f,"build"),saved={agent:process.env.SERVER_AGENT_SECRET,origin:process.env.ORIGIN_HMAC_SECRET}
    process.env.SERVER_AGENT_SECRET="a".repeat(40);process.env.ORIGIN_HMAC_SECRET="b".repeat(40)
    let free=10000
    const run:Command=async(file,args,cwd,env)=>{try{return await h.run(file,args,cwd,env)}catch(error){if(file==="docker"&&args[0]==="build")free=0;throw error}}
    try{
        await assert.rejects(manage_node({node:h.node,operation:"update"},run,{directory:f.local,minimum_mib:0,free_mib:()=>free}),/source rollback deferred until 256 MiB is free/)
        assert.equal(h.containers.get("jazu-staging")?.image,"old");assert.equal(h.containers.get("jazu-staging")?.running,true)
        assert.equal(readFileSync(join(f.local,"site.txt"),"utf8"),"second")
        assert.equal(f.git(f.local,"status","--porcelain","--untracked-files=no"),"")
    }finally{if(saved.agent===undefined)delete process.env.SERVER_AGENT_SECRET;else process.env.SERVER_AGENT_SECRET=saved.agent;if(saved.origin===undefined)delete process.env.ORIGIN_HMAC_SECRET;else process.env.ORIGIN_HMAC_SECRET=saved.origin;f.close()}
})

test("retrying an already fetched source tip reports the actual container replacement",async()=>{
    const f=fixture(),h=container_fixture(f,undefined),saved={agent:process.env.SERVER_AGENT_SECRET,origin:process.env.ORIGIN_HMAC_SECRET}
    process.env.SERVER_AGENT_SECRET="a".repeat(40);process.env.ORIGIN_HMAC_SECRET="b".repeat(40)
    try{
        f.git(f.local,"fetch","origin","master");f.git(f.local,"merge","--ff-only","FETCH_HEAD")
        const result=await manage_node({node:h.node,operation:"update"},h.run,{directory:f.local,minimum_mib:0,wait:async()=>{}})
        assert.equal(result.updated,true)
        assert.equal(h.containers.get("jazu-staging")?.image,"new")
    }finally{if(saved.agent===undefined)delete process.env.SERVER_AGENT_SECRET;else process.env.SERVER_AGENT_SECRET=saved.agent;if(saved.origin===undefined)delete process.env.ORIGIN_HMAC_SECRET;else process.env.ORIGIN_HMAC_SECRET=saved.origin;f.close()}
})

test("container packaging excludes untracked source-side private files",async()=>{
    const f=fixture(),h=container_fixture(f,undefined),saved={agent:process.env.SERVER_AGENT_SECRET,origin:process.env.ORIGIN_HMAC_SECRET}
    process.env.SERVER_AGENT_SECRET="a".repeat(40);process.env.ORIGIN_HMAC_SECRET="b".repeat(40)
    mkdirSync(join(f.local,"shared"));writeFileSync(join(f.local,"shared/private-setting.json"),"synthetic private setting")
    let verified=false
    const run:Command=async(file,args,cwd,env)=>{if(file==="docker"&&args[0]==="build"){assert(!existsSync(join(args.at(-1)!,"shared/private-setting.json")));verified=true}return h.run(file,args,cwd,env)}
    try{
        await manage_node({node:h.node,operation:"update"},run,{directory:f.local,minimum_mib:0,wait:async()=>{}})
        assert(verified);assert.equal(readFileSync(join(f.local,"shared/private-setting.json"),"utf8"),"synthetic private setting")
    }finally{if(saved.agent===undefined)delete process.env.SERVER_AGENT_SECRET;else process.env.SERVER_AGENT_SECRET=saved.agent;if(saved.origin===undefined)delete process.env.ORIGIN_HMAC_SECRET;else process.env.ORIGIN_HMAC_SECRET=saved.origin;f.close()}
})

test("concurrent source edits stop image packaging and retain the user's edit",async()=>{
    const f=fixture(),h=container_fixture(f,undefined),saved={agent:process.env.SERVER_AGENT_SECRET,origin:process.env.ORIGIN_HMAC_SECRET}
    process.env.SERVER_AGENT_SECRET="a".repeat(40);process.env.ORIGIN_HMAC_SECRET="b".repeat(40)
    const run:Command=async(file,args,cwd,env)=>{const result=await h.run(file,args,cwd,env);if(file==="git"&&args[0]==="merge")writeFileSync(join(f.local,"shared/entry.ts"),"concurrent source edit");return result}
    try{
        await assert.rejects(manage_node({node:h.node,operation:"update"},run,{directory:f.local,minimum_mib:0}),/Committed source changed during container packaging/)
        assert(!h.calls.some(call=>call[1]==="build"||call[1]==="stop"))
        assert.equal(readFileSync(join(f.local,"shared/entry.ts"),"utf8"),"concurrent source edit")
    }finally{if(saved.agent===undefined)delete process.env.SERVER_AGENT_SECRET;else process.env.SERVER_AGENT_SECRET=saved.agent;if(saved.origin===undefined)delete process.env.ORIGIN_HMAC_SECRET;else process.env.ORIGIN_HMAC_SECRET=saved.origin;f.close()}
})

test("unsupported kernel memory limits refuse a container update before fetching or changing services",async()=>{
    const f=fixture(),h=container_fixture(f,undefined),saved={agent:process.env.SERVER_AGENT_SECRET,origin:process.env.ORIGIN_HMAC_SECRET}
    process.env.SERVER_AGENT_SECRET="a".repeat(40);process.env.ORIGIN_HMAC_SECRET="b".repeat(40)
    const run:Command=async(file,args,cwd,env)=>file==="docker"&&args[0]==="info"?"false":h.run(file,args,cwd,env)
    try{
        await assert.rejects(manage_node({node:h.node,operation:"update"},run,{directory:f.local,minimum_mib:0}),/memory limits are unavailable/)
        assert(!h.calls.some(c=>c.includes("fetch")||c[1]==="build"||c[1]==="stop"))
        assert.equal(f.git(f.local,"rev-parse","HEAD"),f.before);assert.equal(h.containers.get("jazu-staging")?.running,true)
    }finally{if(saved.agent===undefined)delete process.env.SERVER_AGENT_SECRET;else process.env.SERVER_AGENT_SECRET=saved.agent;if(saved.origin===undefined)delete process.env.ORIGIN_HMAC_SECRET;else process.env.ORIGIN_HMAC_SECRET=saved.origin;f.close()}
})

test("a cold container keeps its previous application until delayed signed readiness",async()=>{
    const f=fixture(),h=container_fixture(f,undefined),secret="h".repeat(40),old={agent:process.env.SERVER_AGENT_SECRET,origin:process.env.ORIGIN_HMAC_SECRET}
    process.env.SERVER_AGENT_SECRET="a".repeat(40);process.env.ORIGIN_HMAC_SECRET=secret
    const health={id:"staging",commit:f.git(f.origin,"rev-parse","HEAD"),roles:h.node.roles,ready:false}
    const server=personal_server({secret,repositories:{},port:0,host:"127.0.0.1",management:health})
    if(!server.listening)await once(server,"listening")
    h.node.deployment!.health_url=`http://127.0.0.1:${(server.address() as {port:number}).port}/health`
    let waits=0
    try{
        const result=await manage_node({node:h.node,operation:"update"},h.run,{directory:f.local,minimum_mib:0,wait:async()=>{
            if(++waits===80){assert([...h.containers.values()].some(c=>c.image==="old"));health.ready=true}
        }})
        assert.equal(result.commit,health.commit);assert(waits>=80)
        assert(![...h.containers.values()].some(c=>c.image==="old"))
    }finally{if(old.agent===undefined)delete process.env.SERVER_AGENT_SECRET;else process.env.SERVER_AGENT_SECRET=old.agent;if(old.origin===undefined)delete process.env.ORIGIN_HMAC_SECRET;else process.env.ORIGIN_HMAC_SECRET=old.origin;await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections()});f.close()}
})

for(const stale of [false,true])test(`signed readiness ${stale?"rejects the old application":"accepts the expected commit and roles"}`,async()=>{
    const f=fixture(),h=runner(f),secret="h".repeat(40),old={agent:process.env.SERVER_AGENT_SECRET,origin:process.env.ORIGIN_HMAC_SECRET}
    process.env.SERVER_AGENT_SECRET="a".repeat(40);process.env.ORIGIN_HMAC_SECRET=secret
    const server=personal_server({secret,repositories:{},port:0,host:"127.0.0.1",management:{id:"personal",commit:stale?f.before:f.after,roles:f.node.roles,ready:true}})
    if(!server.listening)await once(server,"listening")
    f.node.deployment!.health_url=`http://127.0.0.1:${(server.address() as {port:number}).port}/health`
    try{
        const operation=manage_node({node:f.node,operation:"update"},h.run,{directory:f.local,minimum_mib:0,wait:async()=>{}})
        if(stale){await assert.rejects(operation,/expected commit and roles/);assert.equal(f.git(f.local,"rev-parse","HEAD"),f.before)}else assert.equal((await operation).commit,f.after)
    }finally{if(old.agent===undefined)delete process.env.SERVER_AGENT_SECRET;else process.env.SERVER_AGENT_SECRET=old.agent;if(old.origin===undefined)delete process.env.ORIGIN_HMAC_SECRET;else process.env.ORIGIN_HMAC_SECRET=old.origin;await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections()});f.close()}
})
