import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { spawn, execFile } from "node:child_process"
import { promisify } from "node:util"
import { createServer } from "node:http"
import { once } from "node:events"

test("one node serves the LAN while its cloud is unavailable and starts its roles in one process", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-node-lan-")), entry = new URL("../../../../src/action/node.ts", import.meta.url).href
    mkdirSync(join(root,"dist")); writeFileSync(join(root,"dist/index.html"),"<h1>Independent LAN website</h1>");writeFileSync(join(root,"dist/.jazu_output.json"),"{}")
    writeFileSync(join(root,"config.json"),JSON.stringify({base_url:"https://example.com",servers:[{id:"personal",roles:["repo","api"],serve:{host:"127.0.0.1",port:0,static:true}}]}))
    const offline = createServer((_request,response)=>{response.writeHead(503);response.end()});let upgrades=0
    offline.on("upgrade",(_request,socket)=>{upgrades++;socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n")})
    offline.listen(0,"127.0.0.1");await once(offline,"listening")
    const origin=`http://127.0.0.1:${(offline.address() as {port:number}).port}`
    const program=`import {node_command} from ${JSON.stringify(entry)}; await node_command(${JSON.stringify(root)}, {port:'0'}, ['repo','api'],()=>console.log('NODE_READY')).catch(error=>{console.error(error.message);process.exit(1)});`
    const loader = new URL("../../../../node_modules/tsx/dist/loader.mjs",import.meta.url).href
    const child=spawn(process.execPath,["--import",loader,"--input-type=module","-e",program],{cwd:root,env:{PATH:process.env.PATH,SYSTEMROOT:process.env.SYSTEMROOT,USERPROFILE:process.env.USERPROFILE,HOME:process.env.HOME,JAZU_NODE_ID:"personal",JAZU_ORIGIN:origin,SERVER_AGENT_SECRET:"a".repeat(40),ORIGIN_HMAC_SECRET:"b".repeat(40)},stdio:["ignore","pipe","pipe"],windowsHide:true})
    let output="";child.stdout.on("data",bytes=>{output+=bytes.toString()});child.stderr.on("data",bytes=>{output+=bytes.toString()})
    try {
        await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{clearInterval(poll);reject(Error(output||"node readiness timed out"))},15000);const poll=setInterval(()=>{if(output.includes("NODE_READY")){clearTimeout(timer);clearInterval(poll);resolve()}else if(child.exitCode!==null){clearTimeout(timer);clearInterval(poll);reject(Error(output))}},25)})
        const address=/Node personal LAN site: (http:\/\/[^;]+);/.exec(output)?.[1]
        assert(address,output);assert.equal(await (await fetch(address)).text(),"<h1>Independent LAN website</h1>")
        await new Promise(resolve=>setTimeout(resolve,100));assert.equal(upgrades,1);assert.equal((output.match(/personal node listening/g)||[]).length,1)
    }finally{child.kill();await once(child,"exit").catch(()=>{});offline.close();offline.closeAllConnections();rmSync(root,{recursive:true,force:true})}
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
