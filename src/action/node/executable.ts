/* Executable installs retain a bare source repository and replace only the application after a successful build. */
import { closeSync,existsSync,lstatSync,mkdtempSync,openSync,readFileSync,realpathSync,renameSync,rmSync,statfsSync,unlinkSync,writeFileSync } from "node:fs"
import { join,resolve,sep } from "node:path"
import { randomUUID } from "node:crypto"
import { parseEnv } from "node:util"
import { validate_nodes,type Node_Config } from "../../../shared/nodes.ts"
import type { Command,Managed_Request,Managed_Status } from "./update.ts"
import { service_active,service_operation } from "./service_manager.ts"
import { node_secrets,node_environment } from "./secrets.ts"
import { prepare_pipeline_checkout,type Pipeline_Checkout } from "./pipeline_checkout.ts"
import { node_health } from "./health.ts"
import { copy_programs } from "./programs.ts"
export async function manage_executable(request:Managed_Request,run:Command,options:{minimum_mib?:number,wait?:()=>Promise<void>,health?:(node:Node_Config,commit:string)=>Promise<boolean>}={}):Promise<Managed_Status>{
    validate_nodes([request.node]);const node=request.node,d=node.deployment!
    if(d.method!=="exe"||!d.site_directory||d.directory!==`/opt/jazu/nodes/${node.id}/code`||d.site_directory!==`/opt/jazu/nodes/${node.id}/site`)throw Error("Executable management requires its dedicated node directories")
    const home=`/opt/jazu/nodes/${node.id}`,application=join(home,"application"),env_file=join(d.site_directory,".env"),sidecar=join(d.site_directory,".server/node-site.json")
    const quote=(value:string)=>"'"+value.replace(/'/g,"'\\''")+"'"
    const user=(file:string,args:string[],cwd:string)=>process.getuid?.()===0?run("su",["-s","/bin/sh","-c",["env","-i","PATH=/usr/local/bin:/usr/bin:/bin","HOME=/home/jazu","USER=jazu","GIT_TERMINAL_PROMPT=0",file,...args].map(quote).join(" "),"jazu"],cwd):run(file,args,cwd)
    const git=(...args:string[])=>user("git",args,d.directory)
    if(await git("rev-parse","--is-bare-repository")!=="true")throw Error("The executable source repository must be bare")
    for(const path of [home,d.directory,d.site_directory,application])if(!lstatSync(path).isDirectory()||lstatSync(path).isSymbolicLink()||realpathSync(path)!==path)throw Error("The executable installation directories must not be symlinks")
    const disk=statfsSync(home),available_mib=Math.floor(Number(disk.bavail)*Number(disk.bsize)/1048576);let before=await git("rev-parse",`refs/heads/${d.branch}`)
    const status=async(updated=false):Promise<Managed_Status>=>({id:node.id,method:"exe",branch:d.branch,commit:await git("rev-parse",`refs/heads/${d.branch}`),roles:node.roles,version:JSON.parse(readFileSync(join(application,"BUILD.json"),"utf8")).version??"unknown",active:await service_active(d,run,home),available_mib,updated})
    if(request.operation==="status")return status()
    if(request.operation!=="update")throw Error("Unknown executable node operation")
    if(available_mib<(options.minimum_mib??3072))throw Error("Executable updates require at least 3 GiB free for a staged rebuild")
    for(const path of [env_file,sidecar,join(d.site_directory,".server/server.json")])if(!lstatSync(path).isFile()||lstatSync(path).isSymbolicLink())throw Error("Executable configuration must use regular files")
    if(request.secrets!==undefined&&node_secrets(node.roles,parseEnv(request.secrets))!==request.secrets)throw Error("Executable role secrets must match the role registry")
    const dist=join(d.site_directory,"dist")
    if(existsSync(dist)&&(!lstatSync(dist).isDirectory()||lstatSync(dist).isSymbolicLink()))throw Error("The node output must be a regular site directory")
    const lock=join(d.directory,"jazu-update.lock");let guard:number
    try{guard=openSync(lock,"wx",0o600)}catch{throw Error("Another executable update is already running")}
    let temporary:string|undefined,previous:string|undefined,previous_dist:string|undefined,rendering=false,stopped=false,replaced=false,reference=false,sidecar_changed=false,env_changed=false
    let old_env=Buffer.alloc(0),old_site=Buffer.alloc(0),old_server=Buffer.alloc(0),was_active=false,server_changed=false,pipeline:Pipeline_Checkout|undefined
    const server_file=join(d.site_directory,".server/server.json")
    const ref=`refs/jazu/update-${randomUUID()}`
    try{
        before=await git("rev-parse",`refs/heads/${d.branch}`);old_env=readFileSync(env_file);old_site=readFileSync(sidecar);old_server=readFileSync(server_file);was_active=await service_active(d,run,home)
        await git("fetch","--no-tags","origin",d.branch);const tip=await git("rev-parse","FETCH_HEAD");await git("merge-base","--is-ancestor",before,tip)
        await git("update-ref",ref,tip)
        temporary=mkdtempSync(join(home,".update-"));if(process.getuid?.()===0)await run("chown",["jazu:jazu",temporary],home)
        const source=join(temporary,"code"),site=join(temporary,"build")
        await user("git",["clone","--no-checkout",d.directory,source],temporary)
        await user("git",["checkout","-B",d.branch,tip],source)
        await user("git",["remote","set-url","origin",await git("remote","get-url","origin")],source)
        copy_programs(join(application,"runtime/resources/app"),source)
        await user("npm",["ci","--no-audit","--no-fund"],source)
        const build=`const {native_build}=await import('./src/action/build/native.ts');console.log(JSON.stringify({artifact:await native_build(${JSON.stringify(site)})}));`
        const output=await user("node",["--input-type=module","-e",build],source)
        let artifact:string;try{artifact=JSON.parse(output.trim().split(/\r?\n/).at(-1)!).artifact}catch{throw Error("The executable build returned an invalid artifact")}
        if(typeof artifact!=="string"||!realpathSync(artifact).startsWith(realpathSync(temporary)+sep)||!lstatSync(artifact).isDirectory()||lstatSync(artifact).isSymbolicLink()||!existsSync(join(artifact,"jazu")))throw Error("The executable build escaped its staging directory")
        const metadata=JSON.parse(readFileSync(join(artifact,"BUILD.json"),"utf8"))
        if(metadata.platform!==process.platform||metadata.arch!==process.arch||metadata.source?.commit!==tip)throw Error("The executable build does not match the selected source revision and host")
        if(was_active){await service_operation(d,"stop",run,home);stopped=true}
        previous=join(home,".application-previous-"+randomUUID());renameSync(application,previous)
        try{renameSync(artifact,application);replaced=true}catch(error){renameSync(previous,application);previous=undefined;throw error}
        await git("update-ref",`refs/heads/${d.branch}`,tip,before);reference=true
        pipeline=await prepare_pipeline_checkout(node,(file,args,cwd)=>user(file,args,cwd))
        if(node.roles.includes("pipeline"))copy_programs(join(application,"runtime/resources/app"),pipeline.directory)
        const server=JSON.parse(old_server.toString());server.site.dir=pipeline.directory;server.catalog_dir=d.site_directory;writeFileSync(server_file,JSON.stringify(server)+"\n");server_changed=true
        const config=JSON.parse(readFileSync(join(d.site_directory,"config.json"),"utf8"));config.servers=[node];if(d.origin)config.base_url=d.origin
        writeFileSync(sidecar,JSON.stringify(config,null,2)+"\n");sidecar_changed=true
        if(request.secrets!==undefined){writeFileSync(env_file,node_environment(node,request.secrets));env_changed=true}
        if(existsSync(dist)){previous_dist=join(home,".dist-previous-"+randomUUID());renameSync(dist,previous_dist)}
        rendering=true;await user(join(application,"jazu"),["make","--config",sidecar],d.site_directory)
        stopped=true;await service_operation(d,"restart",run,home)
        let ready=false,observations=0
        for(let attempt=0;attempt<90;attempt++){
            await(options.wait??(()=>new Promise<void>(resolve=>setTimeout(resolve,2000))))()
            const active=await service_active(d,run,home)
            const healthy=active&&(!d.health_url||(options.health?await options.health(node,tip):await node_health(node,d.health_url,parseEnv(readFileSync(env_file,"utf8")).ORIGIN_HMAC_SECRET!,{commit:tip})))
            observations=healthy?observations+1:0;if(observations>=2){ready=true;break}
        }
        if(!ready)throw Error("The updated executable did not become ready at its expected commit and roles")
        const result=await status(true)
        try{rmSync(previous,{recursive:true,force:true})}catch{/* Keep a retired application if filesystem cleanup fails after successful activation. */}previous=undefined
        if(previous_dist){try{rmSync(previous_dist,{recursive:true,force:true})}catch{/* Retain retired generated output when cleanup fails after activation. */}previous_dist=undefined}
        return result
    }catch{
        let failed=false;const restore=async(fn:()=>unknown)=>{try{await fn()}catch{failed=true}}
        if(stopped)await restore(()=>service_operation(d,"stop",run,home))
        if(replaced&&previous){await restore(()=>rmSync(application,{recursive:true,force:true}));await restore(()=>renameSync(previous!,application));previous=undefined}
        if(reference)await restore(()=>git("update-ref",`refs/heads/${d.branch}`,before))
        if(sidecar_changed)await restore(()=>writeFileSync(sidecar,old_site))
        if(env_changed)await restore(()=>writeFileSync(env_file,old_env))
        if(server_changed)await restore(()=>writeFileSync(server_file,old_server))
        if(pipeline)await restore(()=>pipeline!.restore())
        if(pipeline&&node.roles.includes("pipeline"))await restore(()=>copy_programs(join(application,"runtime/resources/app"),pipeline!.directory))
        if(rendering)await restore(()=>rmSync(dist,{recursive:true,force:true}))
        if(previous_dist)await restore(()=>renameSync(previous_dist!,dist))
        if(was_active&&stopped)await restore(()=>service_operation(d,"restart",run,home))
        throw Error(failed?"Executable update rollback failed; inspect the node before retrying":"Executable update failed; the previous application and configuration were restored")
    }finally{
        await git("update-ref","-d",ref).catch(()=>{})
        closeSync(guard);unlinkSync(lock)
        if(temporary&&resolve(temporary).startsWith(resolve(home)+sep+".update-"))rmSync(temporary,{recursive:true,force:true})
    }
}
