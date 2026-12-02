/* Called only after the common installer validates source identity, artifact hashes and dedicated paths. */
import { copyFileSync,existsSync,mkdirSync,realpathSync,rmSync,statfsSync,writeFileSync } from "node:fs"
import { join } from "node:path"
import type { Install_Request,Install_Options } from "./install.ts"
import { manage_node,type Command } from "./update.ts"
export async function install_container(request:Install_Request,run:Command,options:Install_Options={}):Promise<{id:string,active:true,commit:string}>{
    const node=request.node,d=node.deployment!,home=`/opt/jazu/nodes/${node.id}`,site=d.site_directory!
    if(d.method!=="container")throw Error("Container installation requires a container deployment")
    if((d.init??"systemd")==="systemd")await run("systemctl",["enable","--now","docker"],"/")
    else if(d.init==="openrc"){await run("rc-update",["add","docker","default"],"/");await run("rc-service",["docker","start"],"/")}
    else {await run("sv",["up","/var/service/docker"],"/")}
    let existing="";try{existing=await run("docker",["inspect","--format","{{.Id}}",d.container!],"/")}catch{}
    if(existing.trim())throw Error("A container with this node name already exists; inspect it before provisioning")
    const volumes=await run("docker",["volume","ls","--format","{{.Name}}"],"/")
    if(volumes.split(/\r?\n/).some(name=>name.startsWith(d.container!+"-")))throw Error("Storage for this node name already exists; preserve or recover it before provisioning")
    mkdirSync("/opt/jazu/nodes",{recursive:true,mode:0o755})
    if(realpathSync("/opt/jazu/nodes")!=="/opt/jazu/nodes")throw Error("The node installation parent must not be a symlink")
    const disk=statfsSync("/opt/jazu/nodes")
    if(Number(disk.bavail)*Number(disk.bsize)<(options.minimum_mib??2048)*1024**2)throw Error("Container installation requires at least 2 GiB free")
    let created=false
    try{
        mkdirSync(home,{mode:0o755});created=true
        await run("git",["clone","--branch",d.branch,join(request.staging,"source.bundle"),d.directory],home)
        if(await run("git",["rev-parse","HEAD"],d.directory)!==request.commit)throw Error("The container source revision changed")
        await run("git",["remote","set-url","origin",request.remote],d.directory)
        mkdirSync(join(site,".server"),{recursive:true,mode:0o700})
        const config={...request.config,servers:[node]}
        writeFileSync(join(site,"config.json"),JSON.stringify(config,null,2)+"\n")
        writeFileSync(join(site,".env"),request.secrets+`JAZU_NODE_ID=${node.id}\n`,{mode:0o600,flag:"wx"})
        const archive=join(site,"content.tar");copyFileSync(join(request.staging,"content.tar"),archive)
        await run("chown",["-R","jazu:jazu",site],"/")
        const quote=(value:string)=>"'"+value.replace(/'/g,"'\\''")+"'"
        await run("su",["-s","/bin/sh","-c",["env","-i","PATH=/usr/local/bin:/usr/bin:/bin","tar","-xf",archive,"-C",site].map(quote).join(" "),"jazu"],site)
        rmSync(archive)
        const result=await manage_node({node,operation:"update"},run,{...options,initial:true})
        if(!result.active||result.commit!==request.commit)throw Error("The initial container did not confirm the selected source revision")
        return {id:node.id,active:true,commit:result.commit}
    }catch(error){
        if(created)rmSync(home,{recursive:true,force:true})
        throw Error(`Container installation failed: ${error instanceof Error?error.message:"unknown stage"}; the existing node data was preserved`)
    }
}
