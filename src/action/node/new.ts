/* Coordinate provisioning while retaining connection credentials only in this controller's memory. */
import { build } from "esbuild"
import { randomUUID } from "node:crypto"
import { spawn } from "node:child_process"
import { copyFileSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,statSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import type { flags } from "../../cli/config.ts"
import { validate_nodes,type Node_Config } from "../../../shared/nodes.ts"
import type { site_config } from "../../../shared/config.ts"
import { prepare_node_artifacts,add_native_artifact,add_onion_artifact } from "./artifacts.ts"
import { upload_artifacts } from "./transfer.ts"
import { parse_target,ssh_shell } from "./ssh.ts"
import { host_probe_program,parse_host_probe,prerequisite_program } from "./prerequisites.ts"
import { node_secrets } from "./secrets.ts"
import { append_access,check_new_access } from "./access.ts"
import type { Install_Request } from "./install.ts"
import { provisioning_source } from "./source_metadata.ts"
import type { Node_Artifacts } from "./artifacts.ts"
import type { Node_Method } from "./request.ts"
import { mutate_node_catalog } from "./catalog.ts"
export async function local_shell(program:string,privileged=false):Promise<string>{
    if(process.platform!=="linux")throw Error("Local node provisioning requires Linux; supply an SSH target for a Linux host")
    return new Promise((resolve,reject)=>{
        const child=spawn(privileged&&process.getuid?.()!==0?"sudo":"sh",privileged&&process.getuid?.()!==0?["-n","sh","-s"]:["-s"],{env:{PATH:process.env.PATH,HOME:process.env.HOME},stdio:["pipe","pipe","ignore"]})
        let output="",settled=false
        const timer=setTimeout(()=>{child.kill();finish(new Error("Local provisioning timed out"))},90*60_000)
        function finish(error?:Error){if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve(output)}
        child.stdout.on("data",bytes=>{output+=bytes.toString();if(output.length>1024*1024){child.kill();finish(Error("Local provisioning response exceeded its limit"))}})
        child.on("error",()=>finish(Error("Cannot start local provisioning; install sudo or run as root")))
        child.on("close",code=>finish(code===0?undefined:Error("Local provisioning failed; passwordless sudo or root is required")))
        child.stdin.on("error",()=>{});child.stdin.end(program)
    })
}
export async function persist_new_node(file:string,node:Node_Config):Promise<void>{
    await mutate_node_catalog(file,servers=>{
        const existing=servers.find(item=>item.id===node.id)
        if(existing?.deployment)throw Error("Duplicate node deployment in the public catalog")
        return existing?servers.map(item=>item.id===node.id?{...item,...node}:item):[...servers,node]
    })
}
export async function new_command(root:string,flags:flags,config:site_config):Promise<void>{
    const id=String(flags.node_target??""),method=String(flags.node_new_method??"script")
    validate_nodes([{id,roles:[]}])
    if(!["script","exe","container"].includes(method))throw Error("Choose the exe, script or container installation method")
    if(!flags.config_file)throw Error("Node creation requires an authored config.json file")
    const authored=config.servers.find(node=>node.id===id)
    const serve=authored?.serve?{...config.serve,...authored.serve}:undefined
    if(authored?.deployment)throw Error("This node name already has a deployment in the public catalog")
    if(authored?.roles.includes("people"))throw Error("The people service is not implemented")
    const connection=flags.node_new_remote==="true"?process.env.JAZU_NODE_CONNECT_TARGET:undefined
    if(flags.node_new_remote==="true"&&!connection)throw Error("The new node's private SSH target is missing")
    const target=connection?parse_target(connection):undefined
    if(!target&&process.platform!=="linux")throw Error("Local node provisioning requires Linux; supply an SSH target for a Linux host")
    const env_file=process.env.JAZU_ENV_FILE??join(root,".env")
    check_new_access(env_file,id,connection)
    const secrets=node_secrets(authored?.roles??[],{...process.env,JAZU_ORIGIN:new URL(config.base_url).origin})
    const shell=(program:string,privileged=false)=>target?ssh_shell(target,program,undefined,privileged):local_shell(program,privileged)
    const host=parse_host_probe(await shell(host_probe_program))
    const selected=provisioning_source(fileURLToPath(new URL("../../../",import.meta.url)),root)
    const {branch,origin:remote}=selected.metadata
    let staging:string|undefined,artifacts:Node_Artifacts|undefined
    try {
        artifacts=await prepare_node_artifacts(selected.directory,root,branch,{programs:fileURLToPath(new URL("../../../",import.meta.url))})
        if(serve?.onion)await add_onion_artifact(artifacts,root,serve.onion)
        const copied_native=method==="exe"&&await add_native_artifact(artifacts,host)
        const transfer_mib=Math.ceil(artifacts.files.reduce((total,item)=>total+statSync(item.file).size,0)/1048576)
        const required_mib=(method==="container"?8192:method==="exe"&&!copied_native?4096:2048)+transfer_mib
        const check_storage=(report:typeof host)=>{if(report.temporary_mib!==undefined&&report.temporary_mib<transfer_mib+128)throw Error("The host has insufficient temporary storage for its provisioning artifacts");if(report.installation_mib!==undefined&&report.installation_mib<required_mib)throw Error(`Provisioning requires at least ${required_mib} MiB free for artifacts and installation`)}
        check_storage(host)
        console.log(`Installing prerequisites for node ${id}`)
        const prerequisites=await shell(prerequisite_program(host,{method:method as Node_Method,build:method==="exe"&&!copied_native,browser:method!=="container"&&authored?.roles.includes("browser"),tor:method!=="container"&&Boolean(serve?.onion)}),true)
        if(prerequisites.trim()!=="ready=true")throw Error(prerequisites.startsWith("error=")?prerequisites.slice(6).trim():"The host did not confirm its prerequisites")
        check_storage(parse_host_probe(await shell(host_probe_program)))
        staging=target?(await shell("umask 077; mktemp -d /tmp/jazu-provision.XXXXXXXX\n")).trim():mkdtempSync("/tmp/jazu-provision.AB")
        if(!/^\/tmp\/jazu-provision\.[A-Za-z0-9]{8,32}$/.test(staging))throw Error("The host returned an invalid transfer directory")
        if(target)await upload_artifacts(target,staging,artifacts.files)
        else for(const item of artifacts.files)copyFileSync(item.file,join(staging,item.name))
        const home=`/opt/jazu/nodes/${id}`,node:Node_Config={...authored,id,roles:authored?.roles??[],...(serve?{serve}:{}),deployment:{method:method as Node_Method,directory:home+"/code",site_directory:home+"/site",branch,...(method==="container"?{container:`jazu-${id}`,image:`jazu-${id}`}:{service:`jazu-${id}`}),init:host.init,...(host.runit_directory?{runit_directory:host.runit_directory}:{}),env_file:home+"/site/.env",origin:new URL(config.base_url).origin}}
        const request:Install_Request={node,staging,checksums:artifacts.checksums,commit:artifacts.commit,remote,config,secrets}
        const bundle=(await build({entryPoints:[fileURLToPath(new URL("./install.ts",import.meta.url))],bundle:true,write:false,format:"esm",platform:"node",target:"node22",logLevel:"silent"})).outputFiles[0].text
        const delimiter="JAZU_"+randomUUID().replace(/-/g,"")
        const program=bundle+`\ntry{console.log(JSON.stringify({result:await install_node(${JSON.stringify(request)})}))}catch(error){console.log(JSON.stringify({error:error instanceof Error?error.message:'Node installation failed'}))}\n`
        console.log(`Installing node ${id} as the jazu service user`)
        const output=await shell(`node --input-type=module <<'${delimiter}'\n${program}\n${delimiter}\n`,true)
        let reply:{result?:{id:string,ports?:string[],http_port?:number},error?:string};try{reply=JSON.parse(output.trim())}catch{throw Error("The host returned an invalid installation response")}
        if(reply.error)throw Error(reply.error)
        if(reply.result?.id!==id)throw Error("The host did not confirm the selected node's installation")
        if(method==="container")node.deployment!.ports=reply.result.ports;else node.deployment!.http_port=reply.result.http_port
        const port=method==="container"?Number(reply.result.ports?.find(value=>value.endsWith(":8788"))?.split(":").at(-2)):reply.result.http_port
        if(!port)throw Error("The host did not confirm its node listener port")
        node.deployment!.health_url=`http://127.0.0.1:${port}/health`
        validate_nodes([node])
        if(connection)append_access(env_file,id,connection)
        else {const directory=join(root,".cache/node-local");mkdirSync(directory,{recursive:true});writeFileSync(join(directory,id+".json"),JSON.stringify({directory:node.deployment!.directory}),{mode:0o600})}
        await persist_new_node(String(flags.config_file),node)
        console.log(JSON.stringify(reply.result))
        await(await import("./enroll.ts")).enroll_node_cloud(root,flags,node)
    } finally {
        artifacts?.dispose();selected.dispose()
        if(staging&&/^\/tmp\/jazu-provision\.[A-Za-z0-9]{8,32}$/.test(staging))await shell(`rm -rf -- '${staging}'\n`,true).catch(()=>{})
    }
}
