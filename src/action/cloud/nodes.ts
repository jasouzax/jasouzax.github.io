/* Cloud owns tunnel enrollment; access operands remain in this controller rather than worker messages. */
import { build } from "esbuild"
import { randomUUID } from "node:crypto"
import { existsSync,readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import type { site_config } from "../../../shared/config.ts"
import type { Node_Config } from "../../../shared/nodes.ts"
import { access_value,access_variable } from "../node/access.ts"
import { parse_target,ssh_shell,type SSH_Target } from "../node/ssh.ts"
import { local_shell } from "../node/new.ts"
import { host_probe_program,parse_host_probe,type Host_Probe } from "../node/prerequisites.ts"
import { tunnel_release,type Tunnel_Release } from "../node/tunnel_release.ts"
export type Tunnel_Node={node:Node_Config,target?:SSH_Target,host:Host_Probe,release:Tunnel_Release}
export function managed_tunnel_nodes(config:Pick<site_config,"servers">):Node_Config[]{
    return config.servers.filter(node=>node.deployment?.directory===`/opt/jazu/nodes/${node.id}/code`&&node.deployment.site_directory===`/opt/jazu/nodes/${node.id}/site`&&node.roles.some(role=>["repo","api","pipeline"].includes(role)))
}
export async function inspect_tunnel_nodes(root:string,config:site_config,environment:NodeJS.ProcessEnv=process.env,deps:{shell?:(node:Node_Config,target:SSH_Target|undefined,program:string,privileged:boolean)=>Promise<string>,release?:typeof tunnel_release}={}):Promise<Tunnel_Node[]>{
    const selected=managed_tunnel_nodes(config),releases=new Map<string,Promise<Tunnel_Release>>()
    const results=await Promise.allSettled(selected.map(async node=>{
        const d=node.deployment!,marker=join(root,".cache/node-local",node.id+".json")
        let local=false
        if(!environment[access_variable(node.id)]&&existsSync(marker)){
            const association=JSON.parse(readFileSync(marker,"utf8"));if(association.directory!==d.directory)throw Error("The local node association does not match its deployment");local=true
        }
        const value=local?undefined:access_value(node.id,environment)
        if(!local&&!value)throw Error("Private SSH access is missing")
        const target=value?parse_target(value):undefined
        const shell=(program:string,privileged=false)=>deps.shell?deps.shell(node,target,program,privileged):target?ssh_shell(target,program,d.ssh_fingerprint,privileged):local_shell(program,privileged)
        const host=parse_host_probe(await shell(host_probe_program))
        if(d.init&&d.init!==host.init)throw Error("The deployment init system no longer matches this host")
        if((await shell(`test -d '${d.directory}' && printf '%s\\n' 'privileged=true'\n`,true)).trim()!=="privileged=true")throw Error("The node installation is missing or privilege checks failed")
        if(!releases.has(host.architecture))releases.set(host.architecture,(deps.release??tunnel_release)(host.architecture))
        return {node,target,host,release:await releases.get(host.architecture)!}
    }))
    const problems=results.flatMap((result,index)=>result.status==="rejected"?[`${selected[index].id}: ${result.reason instanceof Error?result.reason.message:"node preflight failed"}`]:[])
    if(problems.length)throw Error("Node tunnel preflight failed:\n"+problems.join("\n"))
    return results.flatMap(result=>result.status==="fulfilled"?[result.value]:[])
}
export async function provision_tunnel_nodes(nodes:Tunnel_Node[],environment:NodeJS.ProcessEnv=process.env,deps:{execute?:(node:Node_Config,target:SSH_Target|undefined,program:string)=>Promise<string>}={}):Promise<void>{
    for(const {node}of nodes)if(!environment[`SERVER_TUNNEL_TOKEN_${node.id.toUpperCase().replace(/-/g,"_")}`])throw Error(`Cloud did not return the connector token for node ${node.id}`)
    if(!nodes.length)return
    const bundle=(await build({entryPoints:[fileURLToPath(new URL("../node/tunnel.ts",import.meta.url))],bundle:true,write:false,format:"esm",platform:"node",target:"node22",logLevel:"silent"})).outputFiles[0].text
    for(const {node,target,release}of nodes){
        const token=environment[`SERVER_TUNNEL_TOKEN_${node.id.toUpperCase().replace(/-/g,"_")}`]!,delimiter="JAZU_"+randomUUID().replace(/-/g,"")
        const program=bundle+`\ntry{console.log(JSON.stringify({result:await install_tunnel(${JSON.stringify({node,token,release})})}))}catch(error){console.log(JSON.stringify({error:error instanceof Error?error.message:'Connector setup failed'}))}\n`
        const input=`node --input-type=module <<'${delimiter}'\n${program}\n${delimiter}\n`
        const output=deps.execute?await deps.execute(node,target,input):target?await ssh_shell(target,input,node.deployment!.ssh_fingerprint,true):await local_shell(input,true)
        let reply:{result?:{id:string,tunnel:boolean},error?:string};try{reply=JSON.parse(output.trim())}catch{throw Error(`Node ${node.id} returned an invalid connector response`)}
        if(reply.error)throw Error(`Node ${node.id}: ${reply.error}`)
        if(reply.result?.id!==node.id||!reply.result.tunnel)throw Error(`Node ${node.id} did not confirm its connector service`)
        console.log(`Node ${node.id} cloud connector is active`)
    }
}
