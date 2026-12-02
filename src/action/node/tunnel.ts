/* Tunnel tokens travel over management stdin and are read from a private file, never process arguments. */
import { createHash,randomUUID } from "node:crypto"
import { closeSync,chmodSync,existsSync,lstatSync,mkdirSync,openSync,readFileSync,realpathSync,renameSync,rmSync,unlinkSync,writeFileSync } from "node:fs"
import { join,dirname } from "node:path"
import { validate_nodes,type Node_Config } from "../../../shared/nodes.ts"
import { service_plan } from "./service.ts"
import { service_active,service_operation } from "./service_manager.ts"
import { validate_tunnel_release,type Tunnel_Release } from "./tunnel_release.ts"
import { command,type Command } from "./update.ts"
export type Tunnel_Request={node:Node_Config,token:string,release:Tunnel_Release}
export async function install_tunnel(request:Tunnel_Request,run:Command=command,options:{wait?:()=>Promise<void>}={}):Promise<{id:string,tunnel:true}>{
    validate_nodes([request.node]);validate_tunnel_release(request.release)
    const {node,release,token}=request,d=node.deployment,home=`/opt/jazu/nodes/${node.id}`,config=`/etc/jazu/nodes/${node.id}`
    if(process.getuid?.()!==0)throw Error("Tunnel installation requires root")
    if(!d||d.directory!==home+"/code"||d.site_directory!==home+"/site"||!existsSync(home)||!node.roles.some(role=>["repo","api","pipeline"].includes(role)))throw Error("Tunnel setup requires a provisioned HTTP node")
    if(release.architecture!==process.arch||!token||token.length>32768||!/^[A-Za-z0-9+/_=.-]+$/.test(token))throw Error("Invalid node connector credentials or architecture")
    for(const directory of ["/opt/jazu","/opt/jazu/toolchain","/etc/jazu","/etc/jazu/nodes",config]){
        mkdirSync(directory,{recursive:true,mode:0o755});const stat=lstatSync(directory)
        if(!stat.isDirectory()||stat.isSymbolicLink()||realpathSync(directory)!==directory||stat.uid!==0||stat.mode&0o022)throw Error("Connector configuration requires root-owned directories")
    }
    const binary=`/opt/jazu/toolchain/cloudflared-${release.version}-${release.architecture}`,token_file=join(config,"tunnel-token"),manifest=join(config,"tunnel.json")
    const plan=service_plan(d.init??"systemd",{id:node.id,suffix:"tunnel",runit_directory:d.runit_directory,directory:d.site_directory,executable:binary,args:["tunnel","--no-autoupdate","run","--token-file",token_file]})
    const guard=openSync(join(config,"tunnel.lock"),"wx",0o600)
    try{
    let prior:{files:{path:string,sha256:string}[]}|undefined
    if(existsSync(manifest)){if(!lstatSync(manifest).isFile()||lstatSync(manifest).isSymbolicLink())throw Error("The connector manifest must be a regular file");try{prior=JSON.parse(readFileSync(manifest,"utf8"))}catch{throw Error("Invalid connector service manifest")}}
    if(prior&&(!Array.isArray(prior.files)||JSON.stringify(prior.files.map(file=>file.path).sort())!==JSON.stringify(plan.files.map(file=>file.path).sort())))throw Error("The connector init layout changed; inspect its service migration before updating")
    const old_files=new Map<string,Buffer>()
    for(const file of plan.files)if(existsSync(file.path)){
        if(!lstatSync(file.path).isFile()||lstatSync(file.path).isSymbolicLink())throw Error("The connector service destination is not a regular file")
        const bytes=readFileSync(file.path),expected=prior?.files?.find(item=>item.path===file.path)?.sha256
        if(!expected||createHash("sha256").update(bytes).digest("hex")!==expected)throw Error("The connector service has existing edits; inspect it before updating")
        old_files.set(file.path,bytes)
    }
    if(existsSync(token_file)&&(!lstatSync(token_file).isFile()||lstatSync(token_file).isSymbolicLink()))throw Error("The connector token must be a regular file")
    for(const [file,...args]of plan.enable)if(file==="ln"){
        let stat;try{stat=lstatSync(args.at(-1)!)}catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT")continue;throw error}
        if(!prior||!stat.isSymbolicLink()||!existsSync(args.at(-1)!)||realpathSync(args.at(-1)!)!==realpathSync(args[1]))throw Error("The connector's active runit service has existing edits")
    }
    const old_token=existsSync(token_file)?readFileSync(token_file):undefined,old_manifest=existsSync(manifest)?readFileSync(manifest):undefined
    let activated=false
    try{
        const valid_binary=()=>existsSync(binary)&&lstatSync(binary).isFile()&&!lstatSync(binary).isSymbolicLink()&&lstatSync(binary).uid===0&&!(lstatSync(binary).mode&0o022)&&createHash("sha256").update(readFileSync(binary)).digest("hex")===release.sha256
        if(!valid_binary()){
            if(existsSync(binary))throw Error("The installed connector failed integrity verification")
            const temporary=binary+".download-"+randomUUID()
            try{
                await run("curl",["--proto","=https","--proto-redir","=https","--tlsv1.2","-fLsS","--max-time","900",release.url,"-o",temporary],"/")
                if(!lstatSync(temporary).isFile()||lstatSync(temporary).size>128*1024*1024||createHash("sha256").update(readFileSync(temporary)).digest("hex")!==release.sha256)throw Error("The downloaded connector failed SHA-256 verification")
                chmodSync(temporary,0o755);renameSync(temporary,binary)
            }finally{rmSync(temporary,{force:true})}
        }
        const temporary=join(config,".token-"+randomUUID())
        try{writeFileSync(temporary,token+"\n",{mode:0o600,flag:"wx"});await run("chown",["jazu:jazu",temporary],"/");renameSync(temporary,token_file)}finally{rmSync(temporary,{force:true})}
        for(const file of plan.files){mkdirSync(dirname(file.path),{recursive:true});writeFileSync(file.path,file.text,{mode:file.mode,flag:old_files.has(file.path)?"w":"wx"})}
        activated=true;for(const [file,...args]of plan.enable){if(file==="ln"&&existsSync(args.at(-1)!))continue;await run(file,args,"/")}
        if(old_manifest)await service_operation({...d,service:plan.name,service_scope:"system"},"restart",run,"/")
        await(options.wait??(()=>new Promise<void>(resolve=>setTimeout(resolve,1000))))()
        if(!await service_active({...d,method:"script",service:plan.name,service_scope:"system"},run,"/"))throw Error("The connector service did not remain active")
        writeFileSync(manifest,JSON.stringify({files:plan.files.map(file=>({path:file.path,sha256:createHash("sha256").update(file.text).digest("hex")}))})+"\n",{mode:0o600})
        return {id:node.id,tunnel:true}
    }catch{
        if(activated)for(const [file,...args]of plan.disable)await run(file,args,"/").catch(()=>{})
        for(const file of plan.files){const previous=old_files.get(file.path);if(previous)writeFileSync(file.path,previous);else if(existsSync(file.path))unlinkSync(file.path)}
        if(old_token){writeFileSync(token_file,old_token,{mode:0o600});await run("chown",["jazu:jazu",token_file],"/")}else rmSync(token_file,{force:true})
        if(old_manifest)writeFileSync(manifest,old_manifest);else rmSync(manifest,{force:true})
        if(old_manifest){for(const [file,...args]of plan.enable)await run(file,args,"/").catch(()=>{});await service_operation({...d,service:plan.name,service_scope:"system"},"restart",run,"/").catch(()=>{})}
        throw Error("Connector setup failed; its previous service and token were restored")
    }
    }finally{closeSync(guard);unlinkSync(join(config,"tunnel.lock"))}
}
