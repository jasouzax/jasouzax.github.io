/* The privileged installer owns only a fresh node directory and newly created boot-service files. */
import { createHash } from "node:crypto"
import { createReadStream, existsSync, lstatSync, mkdirSync, readFileSync,realpathSync,renameSync,rmSync, statfsSync, unlinkSync, writeFileSync } from "node:fs"
import { parseEnv } from "node:util"
import { join, resolve } from "node:path"
import { validate_nodes, type Node_Config } from "../../../shared/nodes.ts"
import { command, type Command } from "./update.ts"
import { service_plan } from "./service.ts"
import { node_secrets,node_environment } from "./secrets.ts"
import { available_node_port } from "./port.ts"
import { prepare_pipeline_checkout } from "./pipeline_checkout.ts"
import { node_health } from "./health.ts"
import { copy_programs } from "./programs.ts"
import type { transfer_content } from "./content.ts"
export type Install_Request = { node: Node_Config, staging: string, checksums: Record<string,string>, commit: string, remote: string, config: Record<string,unknown>, secrets: string }
export type Install_Options = {minimum_mib?:number,wait?:()=>Promise<void>,transfer?:typeof transfer_content,health?:(node:Node_Config,commit:string)=>Promise<boolean>}
export async function install_node(request: Install_Request, run: Command = command, options: Install_Options = {}): Promise<{ id: string, active: true, commit: string,ports?:string[],http_port?:number }> {
    validate_nodes([request.node])
    const {node,staging}=request,d=node.deployment
    if(!d)throw Error("Node installation requires deployment settings")
    if(process.getuid?.()!==0)throw Error("Node installation requires root")
    if(node_secrets(node.roles,parseEnv(request.secrets))!==request.secrets)throw Error("The node environment must contain only its declared role values")
    const home=`/opt/jazu/nodes/${node.id}`
    if(d.directory!==home+"/code"||d.site_directory!==home+"/site"||d.env_file!==home+"/site/.env"||(d.method!=="container"?d.service!==`jazu-${node.id}`:d.container!==`jazu-${node.id}`)||d.service_scope==="user")throw Error("New node paths must use their dedicated installation directory")
    if(!/^\/tmp\/jazu-provision\.[A-Za-z0-9]{8,32}$/.test(staging)||!lstatSync(staging).isDirectory()||lstatSync(staging).isSymbolicLink())throw Error("Invalid provisioning staging directory")
    if(!/^[0-9a-f]{40,64}$/.test(request.commit))throw Error("Invalid provisioning revision")
    const remote=new URL(request.remote)
    if(!["https:","ssh:"].includes(remote.protocol)||remote.password||remote.protocol==="https:"&&remote.username||remote.search||remote.hash)throw Error("Source origin must be a credential-free HTTPS or SSH URL")
    if(Boolean(node.serve?.onion)!==Boolean(request.checksums["onion.tar"]))throw Error("The configured Tor node requires its matching onion key archive")
    for(const name of ["source.bundle","content.tar",...(["native.tar","onion.tar","programs.tar"].filter(name=>request.checksums[name]))]){
        const file=join(staging,name),stat=lstatSync(file)
        if(!stat.isFile()||stat.isSymbolicLink()||!/^\w{64}$/.test(request.checksums[name]??""))throw Error("Invalid provisioning artifact")
        const hash=createHash("sha256");for await(const bytes of createReadStream(file))hash.update(bytes)
        if(hash.digest("hex")!==request.checksums[name])throw Error("Provisioning artifact checksum mismatch")
    }
    if(existsSync(home))throw Error("The node installation directory already exists; inspect it before retrying")
    if(d.method==="container")return(await import("./install_container.ts")).install_container(request,run,options)
    const plan=service_plan(d.init??"systemd",{id:node.id,runit_directory:d.runit_directory,directory:d.site_directory,executable:d.method==="exe"?join(home,"application/jazu"):"/usr/bin/env",args:[...(d.method==="exe"?[]:["PATH=/usr/local/bin:/usr/bin:/bin","node",join(d.directory,"src/main.ts")]),"node","--config",join(d.site_directory,".server/node-site.json"),`--JAZU_NODE_ID=${node.id}`],env_file:join(d.site_directory,".env")})
    for(const file of plan.files)if(existsSync(file.path))throw Error("The boot-service destination already exists; inspect it before retrying")
    for(const [file,...args]of plan.enable)if(file==="ln"){try{lstatSync(args.at(-1)!);throw Error("The active service destination already exists; inspect it before retrying")}catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error}}
    mkdirSync("/opt/jazu/nodes",{recursive:true,mode:0o755})
    if(resolve("/opt/jazu/nodes")!==await run("realpath",["/opt/jazu/nodes"],"/"))throw Error("The node installation parent must not be a symlink")
    const disk=statfsSync("/opt/jazu/nodes")
    if(Number(disk.bavail)*Number(disk.bsize)<(options.minimum_mib??2048)*1024**2)throw Error("Node installation requires at least 2 GiB free")
    const written:string[]=[];let created=false,enabled=false
    const quote=(value:string)=>"'"+value.replace(/'/g,"'\\''")+"'"
    const as_user=(args:string[],cwd=d.directory)=>run("su",["-s","/bin/sh","-c",["env","-i","PATH=/usr/local/bin:/usr/bin:/bin","HOME=/home/jazu","USER=jazu",...args].map(quote).join(" "),"jazu"],cwd)
    try {
        mkdirSync(home,{mode:0o755});created=true
        await run("git",["clone","--branch",d.branch,join(staging,"source.bundle"),d.directory],home)
        if(await run("git",["rev-parse","HEAD"],d.directory)!==request.commit)throw Error("Provisioning source revision changed")
        await run("git",["remote","set-url","origin",request.remote],d.directory)
        mkdirSync(d.site_directory,{mode:0o700});mkdirSync(join(d.site_directory,".server"),{mode:0o700})
        const config={...request.config,servers:[node]}
        writeFileSync(join(d.site_directory,"config.json"),JSON.stringify(config,null,2)+"\n")
        writeFileSync(join(d.site_directory,".server/node-site.json"),JSON.stringify(config,null,2)+"\n")
        writeFileSync(join(d.site_directory,".server/server.json"),JSON.stringify({repos_dir:join(d.site_directory,".server/repos"),state_dir:join(d.site_directory,".server"),catalog_dir:d.site_directory,site:{project:"jazu",dir:d.directory,branch:d.branch}})+"\n")
        await run("chown",["-R","jazu:jazu",home],"/")
        // The uploaded staging directory stays private to the SSH login; root copies the public archive for the service user.
        const archive=join(home,"content.tar")
        const fs=await import("node:fs");fs.copyFileSync(join(staging,"content.tar"),archive);await run("chown",["jazu:jazu",archive],"/")
        await as_user(["tar","-xf",archive,"-C",d.site_directory]);unlinkSync(archive)
        if(request.checksums["programs.tar"]){const programs=join(home,"programs.tar");fs.copyFileSync(join(staging,"programs.tar"),programs);await run("chown",["jazu:jazu",programs],"/");await as_user(["tar","-xf",programs,"-C",d.directory]);unlinkSync(programs)}
        if(node.serve?.onion){
            const onion_archive=join(home,"onion.tar");fs.copyFileSync(join(staging,"onion.tar"),onion_archive);await run("chown",["jazu:jazu",onion_archive],"/")
            await as_user(["tar","-xf",onion_archive,"-C",d.site_directory]);unlinkSync(onion_archive)
            await as_user(["chmod","-R","go-rwx",join(d.site_directory,node.serve.onion)])
        }
        const application=join(home,"application")
        if(d.method==="exe"&&request.checksums["native.tar"]){
            mkdirSync(application,{mode:0o755});await run("chown",["jazu:jazu",application],"/")
            const archive=join(home,"native.tar");fs.copyFileSync(join(staging,"native.tar"),archive);await run("chown",["jazu:jazu",archive],"/")
            await as_user(["tar","-xf",archive,"-C",application]);unlinkSync(archive)
        }else{
            await as_user(["npm","ci","--no-audit","--no-fund"])
            if(d.method==="exe"){
                const program=`const {native_build}=await import('./src/action/build/native.ts');console.log(JSON.stringify({artifact:await native_build(${JSON.stringify(join(home,"build"))})}));`
                const output=await as_user(["node","--input-type=module","-e",program]);let artifact:string
                try{artifact=JSON.parse(output.trim().split(/\r?\n/).at(-1)!).artifact}catch{throw Error("The executable build returned an invalid artifact")}
                if(typeof artifact!=="string"||!realpathSync(artifact).startsWith(realpathSync(join(home,"build"))+"/")||!lstatSync(artifact).isDirectory()||lstatSync(artifact).isSymbolicLink())throw Error("The executable build escaped its staging directory")
                renameSync(artifact,application)
            }
        }
        if(d.method==="exe"){
            const metadata=JSON.parse(readFileSync(join(application,"BUILD.json"),"utf8"))
            if(metadata.platform!=="linux"||metadata.arch!==process.arch||metadata.source?.commit!==request.commit||!lstatSync(join(application,"jazu")).isFile()||!(lstatSync(join(application,"jazu")).mode&0o111))throw Error("The executable does not match the selected source revision and host")
        }
        await as_user(d.method==="exe"?[join(application,"jazu"),"make","--config",join(d.site_directory,"config.json")]:["node",join(d.directory,"src/main.ts"),"make","--config",join(d.site_directory,"config.json")],d.site_directory)
        if(d.method==="exe"){
            const bare=join(home,"source.git")
            await as_user(["git","clone","--bare",d.directory,bare]);await as_user(["git","-C",bare,"remote","set-url","origin",request.remote])
            rmSync(d.directory,{recursive:true,force:true});renameSync(bare,d.directory)
            rmSync(join(home,"build"),{recursive:true,force:true})
            const pipeline=await prepare_pipeline_checkout(node,(file,args,cwd)=>as_user([file,...args],cwd))
            if(node.roles.includes("pipeline"))copy_programs(join(application,"runtime/resources/app"),pipeline.directory)
            const file=join(d.site_directory,".server/server.json"),server=JSON.parse(readFileSync(file,"utf8"));server.site.dir=pipeline.directory;writeFileSync(file,JSON.stringify(server)+"\n")
        }
        // Secrets are created after dependency lifecycle scripts and the initial build have finished.
        const env_file=join(d.site_directory,".env")
        d.http_port=await available_node_port()
        d.health_url=`http://127.0.0.1:${d.http_port}/health`
        writeFileSync(env_file,node_environment(node,request.secrets),{mode:0o600,flag:"wx"});await run("chown",["jazu:jazu",env_file],"/")
        for(const file of plan.files){mkdirSync(join(file.path,".."),{recursive:true});writeFileSync(file.path,file.text,{mode:file.mode,flag:"wx"});written.push(file.path)}
        enabled=true;for(const [file,...args]of plan.enable)await run(file,args,"/")
        let ready=false,observations=0
        for(let check=0;check<180;check++){
            await (options.wait??(()=>new Promise<void>(resolve=>setTimeout(resolve,1000))))()
            const init=d.init??"systemd"
            let active=false
            try{active=init==="systemd"?await run("systemctl",["is-active",plan.name],"/")==="active":init==="runit"?(await run("sv",["status",`${d.runit_directory??"/var/service"}/${plan.name}`],"/")).startsWith("run:"):(await run("rc-service",[plan.name,"status"],"/"),true)}catch{}
            const healthy=active&&(options.health?await options.health(node,request.commit):await node_health(node,d.health_url,parseEnv(request.secrets).ORIGIN_HMAC_SECRET!,{commit:request.commit}))
            observations=healthy?observations+1:0;if(observations>=2){ready=true;break}
        }
        if(!ready)throw Error("The installed node did not become ready at its expected commit and roles")
        return {id:node.id,active:true,commit:request.commit,http_port:d.http_port}
    } catch {
        if(enabled)for(const [file,...args]of plan.disable)await run(file,args,"/").catch(()=>{})
        for(const file of written)if(existsSync(file))unlinkSync(file)
        if(created)rmSync(home,{recursive:true,force:true})
        throw Error("Node installation failed; the new service and installation were rolled back")
    }
}
