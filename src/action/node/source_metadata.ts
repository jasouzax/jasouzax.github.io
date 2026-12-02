/* Packaged applications retain only public, credential-free source identity for cross-host builds. */
import { execFileSync } from "node:child_process"
import { existsSync,readFileSync,mkdirSync,mkdtempSync,rmSync } from "node:fs"
import { join,resolve,sep } from "node:path"
export type Source_Metadata={origin:string,branch:string,commit:string}
export function validate_source_metadata(value:unknown):asserts value is Source_Metadata{
    if(!value||typeof value!=="object")throw Error("The application has no public source metadata")
    const metadata=value as Source_Metadata
    if(typeof metadata.origin!=="string"||typeof metadata.branch!=="string"||typeof metadata.commit!=="string"||!/^[a-zA-Z0-9][a-zA-Z0-9/_-]*$/.test(metadata.branch)||metadata.branch.includes("//")||metadata.branch.endsWith("/")||!/^[0-9a-f]{40,64}$/.test(metadata.commit))throw Error("Invalid application source metadata")
    let origin:URL;try{origin=new URL(metadata.origin)}catch{throw Error("The application source origin must be a credential-free HTTPS or SSH URL")}
    if(!["https:","ssh:"].includes(origin.protocol)||origin.password||origin.protocol==="https:"&&origin.username||origin.search||origin.hash)throw Error("The application source origin must be a credential-free HTTPS or SSH URL")
}
export function source_metadata(source:string):Source_Metadata|undefined{
    const git=(...args:string[])=>execFileSync("git",args,{cwd:source,encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim()
    try{
        if(resolve(git("rev-parse","--show-toplevel"))!==resolve(source))throw Error("Not a source checkout root")
        const metadata={origin:git("remote","get-url","origin"),branch:git("branch","--show-current"),commit:git("rev-parse","HEAD")}
        validate_source_metadata(metadata);return metadata
    }catch{
        try{const metadata=JSON.parse(readFileSync(join(source,"package.json"),"utf8")).jazu_build?.source;validate_source_metadata(metadata);return metadata}catch{return undefined}
    }
}
export function provisioning_source(source:string,site:string):{directory:string,metadata:Source_Metadata,dispose():void}{
    const metadata=source_metadata(source);if(!metadata)throw Error("Provisioning requires a source checkout or an application built with public source metadata")
    if(existsSync(join(source,".git")))return {directory:source,metadata,dispose(){}}
    const parent=join(site,".cache/node-provision");mkdirSync(parent,{recursive:true});const temporary=mkdtempSync(join(parent,"source-")),directory=join(temporary,"code")
    const dispose=()=>{if(!resolve(temporary).startsWith(resolve(parent)+sep))throw Error("Source cleanup escaped its cache");rmSync(temporary,{recursive:true,force:true})}
    try{
        const git=(...args:string[])=>execFileSync("git",args,{cwd:temporary,encoding:"utf8",stdio:["ignore","pipe","pipe"],env:{PATH:process.env.PATH,HOME:process.env.HOME,USERPROFILE:process.env.USERPROFILE,SystemRoot:process.env.SystemRoot,SSH_AUTH_SOCK:process.env.SSH_AUTH_SOCK,GIT_TERMINAL_PROMPT:"0"},timeout:10*60_000})
        git("clone","--no-checkout","--single-branch","--branch",metadata.branch,metadata.origin,directory)
        git("-C",directory,"checkout","-B",metadata.branch,metadata.commit)
        return {directory,metadata,dispose}
    }catch{dispose();throw Error("Cannot retrieve the packaged application's source revision for provisioning")}
}
