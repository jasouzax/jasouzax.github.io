import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { spawn, execFile, type ChildProcess } from "node:child_process"
import { promisify } from "node:util"
import { createServer } from "node:http"
import { once } from "node:events"
import { createHash } from "node:crypto"
import { node_health } from "../../../../src/action/node/health.ts"

async function stop_node(child: ChildProcess): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return
    const exited = once(child, "exit")
    const timer = setTimeout(() => child.kill(), 5000)
    try { child.stdin!.end("stop\n"); const [code] = await exited; assert.equal(code, 0, "The node must finish graceful shutdown") }
    finally { clearTimeout(timer) }
}

test("one node serves the LAN while its cloud is unavailable and starts its roles in one process", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-node-lan-")), entry = new URL("../../../../src/action/node.ts", import.meta.url).href
    mkdirSync(join(root,"dist")); writeFileSync(join(root,"dist/index.html"),"<h1>Independent LAN website</h1>");writeFileSync(join(root,"dist/.jazu_output.json"),"{}")
    writeFileSync(join(root,"config.json"),JSON.stringify({base_url:"https://example.com",servers:[{id:"personal",roles:["repo","api"],serve:{host:"127.0.0.1",port:0,static:true}}]}))
    const source = "const api=new API({id:'offline',version:1,access:'public'});api.get('/',()=>true)", revision = createHash("sha256").update(source).digest("hex")
    mkdirSync(join(root,".server/apis/releases"),{recursive:true})
    writeFileSync(join(root,`.server/apis/releases/${revision}.auto.js`),source)
    writeFileSync(join(root,".server/apis/state.json"),JSON.stringify([{id:"offline",version:1,source:join(root,"offline.auto.js"),current:revision}]))
    const offline = createServer((_request,response)=>{response.writeHead(503);response.end()});let upgrades=0
    offline.on("upgrade",(_request,socket)=>{upgrades++;socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n")})
    offline.listen(0,"127.0.0.1");await once(offline,"listening")
    const origin=`http://127.0.0.1:${(offline.address() as {port:number}).port}`
    const program=`import {node_command} from ${JSON.stringify(entry)}; process.stdin.once("data",()=>process.emit("SIGTERM")); await node_command(${JSON.stringify(root)}, {port:'0'}, ['repo','api'],()=>console.log('NODE_READY')).catch(error=>{console.error(error.message);process.exit(1)});`
    const loader = new URL("../../../../node_modules/tsx/dist/loader.mjs",import.meta.url).href
    const child=spawn(process.execPath,["--import",loader,"--input-type=module","-e",program],{cwd:root,env:{PATH:process.env.PATH,SYSTEMROOT:process.env.SYSTEMROOT,USERPROFILE:process.env.USERPROFILE,HOME:process.env.HOME,JAZU_NODE_ID:"personal",JAZU_ORIGIN:origin,SERVER_AGENT_SECRET:"a".repeat(40),ORIGIN_HMAC_SECRET:"b".repeat(40)},stdio:["pipe","pipe","pipe"],windowsHide:true})
    let output="";child.stdout.on("data",bytes=>{output+=bytes.toString()});child.stderr.on("data",bytes=>{output+=bytes.toString()})
    try {
        await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{clearInterval(poll);reject(Error(output||"node readiness timed out"))},15000);const poll=setInterval(()=>{if(output.includes("NODE_READY")){clearTimeout(timer);clearInterval(poll);resolve()}else if(child.exitCode!==null){clearTimeout(timer);clearInterval(poll);reject(Error(output))}},25)})
        const address=/Node personal LAN site: (http:\/\/[^;]+);/.exec(output)?.[1]
        assert(address,output);assert.equal(await (await fetch(address)).text(),"<h1>Independent LAN website</h1>")
        await new Promise(resolve=>setTimeout(resolve,100));assert.equal(upgrades,1);assert.equal((output.match(/personal node listening/g)||[]).length,1)
    }finally{await stop_node(child);offline.close();offline.closeAllConnections();rmSync(root,{recursive:true,force:true})}
})

test("per-node Tor settings reach startup and a missing system binary fails without leaving listeners alive", async () => {
    const root=mkdtempSync(join(tmpdir(),"jazu-node-tor-")),onion="a".repeat(56)+".onion"
    mkdirSync(join(root,"dist"));writeFileSync(join(root,"dist/.jazu_output.json"),"{}");writeFileSync(join(root,"dist/index.html"),"LAN")
    mkdirSync(join(root,onion));writeFileSync(join(root,onion,"hostname"),onion);writeFileSync(join(root,onion,"hs_ed25519_secret_key"),"synthetic fixture")
    writeFileSync(join(root,"config.json"),JSON.stringify({servers:[{id:"personal",roles:["repo"],serve:{host:"127.0.0.1",port:0,static:true,onion}}]}))
    const program=`import {node_command} from ${JSON.stringify(new URL("../../../../src/action/node.ts",import.meta.url).href)};await node_command(${JSON.stringify(root)},{port:'0'},['repo']).catch(error=>{console.error(error.message);process.exitCode=1})`
    try{
        await assert.rejects(promisify(execFile)(process.execPath,["--import",new URL("../../../../node_modules/tsx/dist/loader.mjs",import.meta.url).href,"--input-type=module","-e",program],{cwd:root,timeout:15000,windowsHide:true,env:{PATH:process.env.PATH,SYSTEMROOT:process.env.SYSTEMROOT,USERPROFILE:process.env.USERPROFILE,HOME:process.env.HOME,JAZU_NODE_ID:"personal",JAZU_ORIGIN:"http://127.0.0.1:9",SERVER_AGENT_SECRET:"a".repeat(40),ORIGIN_HMAC_SECRET:"b".repeat(40),TOR_BIN:join(root,"missing-tor")}}),(error:any)=>error.code===1&&/install Tor/.test(error.stderr))
    }finally{rmSync(root,{recursive:true,force:true})}
})

test("an API registration conflict aborts node startup with its holder before opening the agent", { timeout: 20000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-node-api-conflict-"))
    mkdirSync(join(root, ".server/apis"), { recursive: true })
    writeFileSync(join(root, "config.json"), JSON.stringify({ servers: [{ id: "personal", roles: ["repo", "api"] }] }))
    writeFileSync(join(root, ".server/apis/state.json"), JSON.stringify([{ id: "counter", version: 1, source: join(root, "counter.auto.js"), current: "a".repeat(64) }]))
    let upgrades = 0
    const registry = createServer((_request, response) => { response.writeHead(409, { "content-type": "application/json" }); response.end(JSON.stringify({ error: { message: "API counter is held by node other" } })) })
    registry.on("upgrade", (_request, socket) => { upgrades++; socket.destroy() })
    registry.listen(0, "127.0.0.1"); await once(registry, "listening")
    const program = `import {node_command} from ${JSON.stringify(new URL("../../../../src/action/node.ts", import.meta.url).href)};await node_command(${JSON.stringify(root)},{port:'0'},['repo','api']).catch(error=>{console.error(error.message);process.exit(1)})`
    try {
        await assert.rejects(promisify(execFile)(process.execPath, ["--import", new URL("../../../../node_modules/tsx/dist/loader.mjs", import.meta.url).href, "--input-type=module", "-e", program], { cwd: root, timeout: 15000, windowsHide: true, env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME, JAZU_NODE_ID: "personal", JAZU_ORIGIN: `http://127.0.0.1:${(registry.address() as any).port}`, SERVER_AGENT_SECRET: "a".repeat(40), ORIGIN_HMAC_SECRET: "b".repeat(40) } }), (error: any) => error.code === 1 && /counter.*other/.test(error.stderr))
        assert.equal(upgrades, 0)
    } finally { registry.close(); registry.closeAllConnections(); rmSync(root, { recursive: true, force: true }) }
})
test("a provisioned headless node exposes only signed management health on its allocated listener",{timeout:20000},async()=>{
    const root=mkdtempSync(join(tmpdir(),"jazu-node-control-")),reservation=createServer()
    reservation.listen(0,"127.0.0.1");await once(reservation,"listening");const port=(reservation.address() as {port:number}).port;await new Promise<void>(resolve=>reservation.close(()=>resolve()))
    writeFileSync(join(root,"config.json"),JSON.stringify({servers:[{id:"personal",roles:[]}]}))
    const entry=new URL("../../../../src/action/node.ts",import.meta.url).href,loader=new URL("../../../../node_modules/tsx/dist/loader.mjs",import.meta.url).href
    const program=`import {node_command} from ${JSON.stringify(entry)};process.stdin.once("data",()=>process.emit("SIGTERM"));await node_command(${JSON.stringify(root)},{},[],()=>console.log('NODE_READY'));`
    const child=spawn(process.execPath,["--import",loader,"--input-type=module","-e",program],{cwd:root,env:{PATH:process.env.PATH,SYSTEMROOT:process.env.SYSTEMROOT,USERPROFILE:process.env.USERPROFILE,HOME:process.env.HOME,JAZU_NODE_ID:"personal",JAZU_HTTP_PORT:String(port),JAZU_ORIGIN:"http://127.0.0.1:9",SERVER_AGENT_SECRET:"a".repeat(40),ORIGIN_HMAC_SECRET:"b".repeat(40)},stdio:["pipe","pipe","pipe"],windowsHide:true})
    let output="";child.stdout.on("data",bytes=>{output+=bytes.toString()});child.stderr.on("data",bytes=>{output+=bytes.toString()})
    try{
        const start=Date.now();while(!output.includes("NODE_READY")){if(child.exitCode!==null||Date.now()-start>15000)throw Error(output||"control listener startup timed out");await new Promise(resolve=>setTimeout(resolve,25))}
        const url=`http://127.0.0.1:${port}/health`,node={id:"personal",roles:[]}
        assert(await node_health(node,url,"b".repeat(40)));assert(!await node_health({...node,roles:["repo"]},url,"b".repeat(40)));assert(!await node_health(node,url,"b".repeat(40),{commit:"wrong"}))
        const anonymous=await fetch(url);assert.notEqual(anonymous.status,200);await anonymous.body?.cancel()
    }finally{await stop_node(child);rmSync(root,{recursive:true,force:true})}
})
