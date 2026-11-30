/* Windows acceptance for the packaged terminal protocol, using a real ConPTY and process tree. */
import {test} from "node:test"
import assert from "node:assert/strict"
import {spawn} from "node:child_process"
import {join,resolve} from "node:path"
import {pathToFileURL} from "node:url"
import {mkdtemp,rm,readFile} from "node:fs/promises"
import {tmpdir} from "node:os"
import {once} from "node:events"
import {build_gui} from "../../../src/gui/build.ts"
import {Frame_Reader,encode_frame} from "../../../shared/host/frame.ts"

async function host_runtime(){
    const artifact=process.env.JAZU_NATIVE_APP
    if(!artifact)return {directory:await build_gui(process.cwd()),executable:process.execPath,environment:{...process.env}}
    const runtime=join(resolve(artifact),"runtime"),source=join(runtime,"resources/app")
    const {build_gui:installed_build}=await import(pathToFileURL(join(source,"src/gui/build.ts")).href)
    return {directory:await installed_build(process.cwd()),executable:join(runtime,"jazu-runtime.exe"),environment:{...process.env,JAZU_HOST_PATH:resolve(artifact),ELECTRON_RUN_AS_NODE:"1"}}
}

test("Windows terminal is a real TTY, resizes and preserves shell exit status",{skip:process.platform!=="win32",timeout:30000},async()=>{
    const {directory,executable,environment}=await host_runtime(),root=await mkdtemp(join(tmpdir(),"jazu-conpty-"))
    const child=spawn(executable,[join(directory,"host.cjs")],{cwd:root,env:{...environment,JAZU_HOST_CWD:root,JAZU_GUI_PROCESS:"1",JAZU_HOST_SHELL:join(process.env.SYSTEMROOT??"C:\\Windows","System32/cmd.exe")},stdio:["pipe","pipe","pipe"],windowsHide:true})
    const reader=new Frame_Reader(),replies:Record<string,any>[]=[],checks=new Set<()=>void>();let diagnostic=""
    child.stdout.on("data",bytes=>{replies.push(...reader.push(bytes) as Record<string,any>[]);for(const check of checks)check()});child.stderr.on("data",bytes=>{diagnostic+=bytes.toString()})
    const wait=(found:()=>boolean)=>new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{checks.delete(check);reject(Error("Windows terminal did not answer: "+diagnostic+" replies="+replies.map(reply=>reply.type+':'+(reply.code??'')).join(',')+" result="+String(output().match(/CONPTY:(?:true|false|undefined):[0-9a-z]+x[0-9a-z]+/))+" cursor="+output().includes('\x1b[6n')))},10000);const check=()=>{if(found()){clearTimeout(timer);checks.delete(check);resolve()}};checks.add(check);check()})
    const send=(message:unknown)=>child.stdin.write(encode_frame(message)),output=()=>replies.filter(reply=>reply.type==="output").map(reply=>Buffer.from(reply.data,"base64").toString("utf8")).join("")
    try{
        await wait(()=>replies.some(reply=>reply.type==="host_ready"));assert.equal(replies.find(reply=>reply.type==="host_ready")!.pty,"conpty")
        send({type:"open",id:7,cols:80,rows:24});await wait(()=>replies.some(reply=>reply.type==="opened"&&reply.id===7))
        await wait(()=>output().includes(">"))
        send({type:"resize",id:7,cols:120,rows:40})
        send({type:"input",id:7,data:Buffer.from(`"${process.execPath}" -e "console.log('CON'+'PTY:'+process.stdout.isTTY+':'+process.stdout.columns+'x'+process.stdout.rows);console.log('ENV'+'CLEAN:'+!process.env.JAZU_GUI_PROCESS+':'+!process.env.ELECTRON_RUN_AS_NODE)"\r`).toString("base64")})
        await wait(()=>output().includes("CONPTY:true:120x40")&&output().includes("ENVCLEAN:true:true"))
        if(process.env.JAZU_NATIVE_APP){send({type:"input",id:7,data:Buffer.from("jazu version\r").toString("base64")});await wait(()=>output().includes("0.12.0"))}
        send({type:"input",id:7,data:Buffer.from("exit /b 7\r").toString("base64")});await wait(()=>replies.some(reply=>reply.type==="exit"&&reply.id===7));assert.equal(replies.find(reply=>reply.type==="exit"&&reply.id===7)!.code,7)
    }finally{child.stdin.end();if(child.exitCode===null)child.kill();await once(child,"close").catch(()=>{});await rm(root,{recursive:true,force:true})}
})

test("closing the desktop host terminates Windows terminal descendants",{skip:process.platform!=="win32",timeout:30000},async()=>{
    const {directory,executable,environment}=await host_runtime(),root=await mkdtemp(join(tmpdir(),"jazu-conpty-tree-")),file=join(root,"child.pid")
    const child=spawn(executable,[join(directory,"host.cjs")],{cwd:root,env:{...environment,JAZU_HOST_CWD:root,JAZU_GUI_PROCESS:"1",JAZU_HOST_SHELL:join(process.env.SYSTEMROOT??"C:\\Windows","System32/cmd.exe")},stdio:["pipe","pipe","pipe"],windowsHide:true})
    const host_closed=once(child,"close")
    const reader=new Frame_Reader();let opened=false,pid=0,diagnostic="",terminal=""
    child.stdout.on("data",bytes=>{for(const reply of reader.push(bytes) as Record<string,any>[]){if(reply.type==="opened")opened=true;if(reply.type==="output")terminal+=Buffer.from(reply.data,"base64").toString("utf8")}});child.stderr.on("data",bytes=>{diagnostic+=bytes.toString()})
    try{
        child.stdin.write(encode_frame({type:"open",id:8,cols:80,rows:24}))
        for(let i=0;i<200&&(!opened||!terminal.includes(">"));i++)await new Promise(resolve=>setTimeout(resolve,25));assert(opened,diagnostic)
        child.stdin.write(encode_frame({type:"input",id:8,data:Buffer.from(`"${process.execPath}" -e "require('fs').writeFileSync('${file.replace(/\\/g,"/")}',String(process.pid));setInterval(()=>{},1000)"\r`).toString("base64")}))
        for(let i=0;i<200;i++){try{pid=Number(await readFile(file,"utf8"));if(pid)break}catch{}await new Promise(resolve=>setTimeout(resolve,25))}assert(pid>0,diagnostic)
        const closed=once(child,"close");child.stdin.end();await closed
        let alive=true;for(let i=0;i<100;i++){try{process.kill(pid,0)}catch{alive=false;break}await new Promise(resolve=>setTimeout(resolve,25))}assert.equal(alive,false)
    }finally{if(child.exitCode===null)child.kill();await host_closed;await rm(root,{recursive:true,force:true})}
})
