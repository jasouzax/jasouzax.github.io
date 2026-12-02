/* Package committed source and allowlisted site content without reading the site's private environment. */
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { createReadStream, mkdirSync, mkdtempSync, rmSync, writeFileSync,readFileSync,readdirSync,realpathSync,lstatSync } from "node:fs"
import { join, resolve, sep,dirname } from "node:path"
import { content_entries } from "./content.ts"
import { public_source_name } from "./source.ts"
import type { Upload } from "./transfer.ts"
export type Node_Artifacts = { directory: string, files: Upload[], checksums: Record<string, string>, branch: string, commit: string, dispose(): void }
export async function add_native_artifact(artifacts:Node_Artifacts,host:{platform:string,architecture:string}):Promise<boolean>{
    if(!process.versions.electron||host.platform!==process.platform||host.architecture!==process.arch)return false
    return package_native_artifact(dirname(dirname(process.execPath)),artifacts,host)
}
export async function package_native_artifact(root:string,artifacts:Node_Artifacts,host:{platform:string,architecture:string}):Promise<boolean>{
    let metadata:{source?:{commit?:string},platform?:string,arch?:string}
    try{metadata=JSON.parse(readFileSync(join(root,"BUILD.json"),"utf8"))}catch{return false}
    if(metadata.source?.commit!==artifacts.commit||metadata.platform!==host.platform||metadata.arch!==host.architecture)return false
    const boundary=realpathSync(root),entries:string[]=[]
    const visit=(name:string,parents=new Set<string>())=>{
        if(name.split("/").some(part=>/^\.env|^\.dev\.vars|^\.npmrc$|\.onion$|\.tfstate|\.tfvars|\.tfplan|^server\.json$/.test(part)||[".git",".cache",".terraform","user_data"].includes(part)))return
        const path=join(root,name),target=realpathSync(path)
        if(target!==boundary&&!target.startsWith(boundary+sep))throw Error("The packaged executable contains an external symlink")
        if(parents.has(target))throw Error("The packaged executable contains a symlink cycle")
        const stat=lstatSync(target);if(!stat.isDirectory()&&!stat.isFile())throw Error("Unsupported executable artifact entry")
        entries.push(name)
        if(stat.isDirectory()){const next=new Set(parents);next.add(target);for(const child of readdirSync(path))visit(name+"/"+child,next)}
    }
    for(const name of ["jazu","runtime","BUILD.json"])visit(name)
    const file=join(artifacts.directory,"native.tar"),list=join(artifacts.directory,"native.files")
    writeFileSync(list,entries.join("\0")+"\0")
    execFileSync("tar",["-chf",file,"--null","--no-recursion","-T",list],{cwd:root,stdio:["ignore","pipe","pipe"]})
    const hash=createHash("sha256");for await(const chunk of createReadStream(file))hash.update(chunk)
    artifacts.files.push({file,name:"native.tar"});artifacts.checksums["native.tar"]=hash.digest("hex");return true
}
export async function prepare_node_artifacts(source: string, site: string, branch: string): Promise<Node_Artifacts> {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9/_-]*$/.test(branch) || branch.includes("//") || branch.endsWith("/")) throw new Error("Invalid provisioning source branch")
    const run = (args: string[]) => execFileSync("git", args, {cwd:source,encoding:"utf8",stdio:["ignore","pipe","pipe"],maxBuffer:8*1024*1024}).trim()
    if (resolve(run(["rev-parse","--show-toplevel"])) !== resolve(source)) throw new Error("Script provisioning requires the root of a Git source checkout")
    const commit=run(["rev-parse",`refs/heads/${branch}`])
    if (!/^[0-9a-f]{40,64}$/.test(commit)) throw new Error("Invalid provisioning source revision")
    const parent=join(site,".cache/node-provision");mkdirSync(parent,{recursive:true})
    const directory=mkdtempSync(join(parent,"artifacts-")), boundary=resolve(parent)+sep
    const dispose=()=>{const target=resolve(directory);if(!target.startsWith(boundary))throw Error("Artifact cleanup escaped its cache");rmSync(target,{recursive:true,force:true})}
    try {
        const bundle=join(directory,"source.bundle"), archive=join(directory,"content.tar"), list=join(directory,"content.files")
        run(["bundle","create",bundle,`refs/heads/${branch}`])
        writeFileSync(list,content_entries(site,file=>file.split(/[\\/]/).every(public_source_name)).join("\0")+"\0")
        execFileSync("tar",["-cf",archive,"--null","--no-recursion","-T",list],{cwd:site,stdio:["ignore","pipe","pipe"]})
        const files: Upload[]=[{file:bundle,name:"source.bundle"},{file:archive,name:"content.tar"}], checksums: Record<string,string>={}
        for (const item of files) {const hash=createHash("sha256");for await(const chunk of createReadStream(item.file))hash.update(chunk);checksums[item.name]=hash.digest("hex")}
        return {directory,files,checksums,branch,commit,dispose}
    } catch {dispose();throw new Error("Cannot package the selected Git branch and public content for provisioning")}
}
