/* Only the pipeline role needs a mutable source checkout beside the packaged application. */
import { existsSync,rmSync } from "node:fs"
import { join } from "node:path"
import type { Node_Config } from "../../../shared/nodes.ts"
import type { Command } from "./update.ts"
export type Pipeline_Checkout={directory:string,restore():Promise<void>}
export async function prepare_pipeline_checkout(node:Node_Config,run:Command):Promise<Pipeline_Checkout>{
    const d=node.deployment!,directory=join(d.site_directory!,".server/engine")
    if(d.method!=="exe"||!node.roles.includes("pipeline"))return{directory:d.directory,restore:async()=>{}}
    let created=false,previous:string|undefined
    const git=(...args:string[])=>run("git",args,directory)
    const restore=async()=>{if(created)rmSync(directory,{recursive:true,force:true});else if(previous)await git("reset","--keep",previous)}
    try{
        if(existsSync(directory)){
            if(await git("status","--porcelain","--untracked-files=no"))throw Error("The executable's pipeline checkout has tracked edits")
            if(await git("branch","--show-current")!==d.branch)throw Error("The pipeline checkout is on another branch")
            previous=await git("rev-parse","HEAD")
        }else{created=true;await run("git",["clone","--branch",d.branch,d.directory,directory],d.site_directory!)}
        await git("fetch","--no-tags","origin",d.branch);await git("merge","--ff-only","FETCH_HEAD")
        return{directory,restore}
    }catch(error){await restore().catch(()=>{});throw error}
}
