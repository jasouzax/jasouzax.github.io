/* Enrollment is a normal cloud CLI task with file paths on argv and credentials in its scoped environment. */
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import type { Node_Config } from "../../../shared/nodes.ts"
import type { flags } from "../../cli/config.ts"
export async function enroll_node_cloud(root:string,flags:flags,node:Node_Config):Promise<void>{
    if(node.deployment?.site_directory!==`/opt/jazu/nodes/${node.id}/site`||!node.roles.some(role=>["repo","api","pipeline"].includes(role)))return
    if(!process.env.CLOUDFLARE_API_TOKEN){console.log(`Node ${node.id} is installed; run jazu cloud force from the cloud administrator's device to enroll its HTTP origin`);return}
    const args=[fileURLToPath(new URL("../../main.ts",import.meta.url)),"cloud","force",...(flags.config_file?["--config",String(flags.config_file)]:[]),...(process.env.JAZU_ENV_FILE?["--env",process.env.JAZU_ENV_FILE]:[])]
    const environment:NodeJS.ProcessEnv={...process.env,JAZU_NODE_ENROLL:"1"}
    if(process.versions.electron)environment.ELECTRON_RUN_AS_NODE="1"
    delete environment.JAZU_PROCESS_WORKER
    console.log(`Enrolling node ${node.id} in the cloud catalog`)
    await new Promise<void>((resolve,reject)=>{
        const child=spawn(process.execPath,args,{cwd:root,env:environment,stdio:["ignore","inherit","inherit"],windowsHide:true})
        child.once("error",()=>reject(Error("Cannot start node cloud enrollment")))
        child.once("exit",code=>code===0?resolve():reject(Error(`Node ${node.id} was installed, but cloud enrollment failed; retry jazu cloud force after resolving the reported preflight problems`)))
    })
}
