/* Public descriptors cross SSH; credentials never enter the remote program or its output. */
import { hostname } from "node:os"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"
import type { Node_Config } from "../../../shared/nodes.ts"
import { manage_node, type Managed_Request, type Managed_Status } from "./update.ts"
import { parse_target, ssh_execute, ssh_shell } from "./ssh.ts"
import { role_def } from "../../server/role.ts"
import { realpathSync,readFileSync,existsSync } from "node:fs"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import { access_value,access_variable } from "./access.ts"
import { node_secrets } from "./secrets.ts"
import { host_probe_program,parse_host_probe,prerequisite_program } from "./prerequisites.ts"
import type { SSH_Target } from "./ssh.ts"

export async function manage_command(nodes: Node_Config[], id: string | undefined, operation: "status" | "update" | "disable", remote: boolean, roles: string[] = [], remove_roles = false): Promise<Managed_Status> {
    id ??= process.env.JAZU_NODE_ID ?? hostname().toLowerCase()
    const existing = nodes.find(node => node.id === id)
    if (!existing) throw new Error("The selected node is not in config.json servers; configure its deployment first")
    if (!remove_roles && roles.some(role => role === "people" || role === "services")) throw new Error("The people service is not implemented; select available roles explicitly")
    roles.forEach(role_def)
    const node = { ...existing, roles: remove_roles ? existing.roles.filter(role => !roles.includes(role)) : [...new Set([...existing.roles, ...roles])] }
    if (!node.deployment) throw new Error("Configure servers[].deployment before managing this node")
    const request: Managed_Request = { operation, node }
    if(roles.length&&node.deployment.site_directory)request.secrets=node_secrets(node.roles,{...process.env,JAZU_ORIGIN:node.deployment.origin??process.env.JAZU_ORIGIN})
    const prepare_browser=async(target?:SSH_Target)=>{
        if(remove_roles||!node.deployment!.site_directory||node.deployment!.method==="container"||!roles.includes("browser")||existing.roles.includes("browser"))return
        const {local_shell}=await import("./new.ts")
        const shell=(program:string,privileged=false)=>target?ssh_shell(target,program,node.deployment!.ssh_fingerprint,privileged):local_shell(program,privileged)
        const host=parse_host_probe(await shell(host_probe_program))
        const output=await shell(prerequisite_program(host,{method:node.deployment!.method as "script"|"exe",browser:true,build:node.deployment!.method==="exe"}),true)
        if(output.trim()!=="ready=true")throw Error(output.startsWith("error=")?output.slice(6).trim():"The browser prerequisites were not confirmed")
    }
    if (!remote) {await prepare_browser();return manage_node(request)}
    if(!process.env[access_variable(id)]){
        const marker=join(process.cwd(),".cache/node-local",id+".json")
        if(existsSync(marker)){
            let local:{directory?:string};try{local=JSON.parse(readFileSync(marker,"utf8"))}catch{throw Error("The local node association is invalid")}
            if(local.directory!==node.deployment.directory)throw Error("The local node association does not match its deployment")
            await prepare_browser()
            if(process.getuid?.()===0)return manage_node(request)
            const {local_shell}=await import("./new.ts")
            const bundle=await build({entryPoints:[fileURLToPath(new URL("./update.ts",import.meta.url))],bundle:true,write:false,format:"esm",platform:"node",target:"node22",logLevel:"silent"})
            const delimiter="JAZU_"+randomUUID().replace(/-/g,"")
            const result=await local_shell(`node --input-type=module <<'${delimiter}'\n${bundle.outputFiles[0].text}\ntry{console.log(JSON.stringify({result:await manage_node(${JSON.stringify(request)})}))}catch(error){console.log(JSON.stringify({error:error instanceof Error?error.message:'Node operation failed'}))}\n${delimiter}\n`,true)
            const reply=JSON.parse(result.trim());if(reply.error)throw Error(reply.error);if(reply.result?.id!==id)throw Error("The local node returned an unexpected status");return reply.result
        }
    }
    const value = access_value(id)
    if (!value) {
        let local = false
        try { local = realpathSync(node.deployment.directory) === realpathSync(process.cwd()) } catch {}
        if (local) {await prepare_browser();return manage_node(request)}
    }
    if (!value) throw new Error("Set SERVER_SSH or the selected node's SERVER_SSH_ID in this device's private environment")
    await prepare_browser(parse_target(value))
    const bundle = await build({ entryPoints: [fileURLToPath(new URL("./update.ts", import.meta.url))], bundle: true, write: false, format: "esm", platform: "node", target: "node22", logLevel: "silent" })
    const program = bundle.outputFiles[0].text.replace(/export\s*\{[^}]*\};?\s*$/, "") + `\ntry { const result=await manage_node(${JSON.stringify(request)}); console.log(JSON.stringify({result})); } catch(error) { console.log(JSON.stringify({error:error instanceof Error?error.message:'Node operation failed'})); }\n`
    const delimiter="JAZU_"+randomUUID().replace(/-/g,"")
    const response = node.deployment.site_directory ? await ssh_shell(parse_target(value),`node --input-type=module <<'${delimiter}'\n${program}\n${delimiter}\n`,node.deployment.ssh_fingerprint,true) : await ssh_execute(parse_target(value), program, node.deployment.ssh_fingerprint)
    let reply: { result?: Managed_Status, error?: string }
    try { reply = JSON.parse(response.trim()) } catch { throw new Error("The managed host returned an invalid response") }
    if (reply.error) throw new Error(reply.error)
    if (!reply.result || reply.result.id !== id) throw new Error("The managed host returned an unexpected node status")
    return reply.result
}
