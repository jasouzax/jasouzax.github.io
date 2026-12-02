/* Transfer ready program outputs only; vendor trees, toolchains and private configuration are excluded. */
import { copyFileSync,existsSync,lstatSync,mkdirSync,readdirSync,realpathSync } from "node:fs"
import { dirname,join,relative,sep } from "node:path"
const private_name=(name:string)=>/^(?:\.env|\.dev\.vars|\.npmrc$)|\.onion$|\.tfstate|\.tfvars|\.tfplan|^server\.json$/i.test(name)||[".git",".cache",".terraform","user_data"].includes(name)
export function program_files(root:string):string[]{
    if(!existsSync(join(root,"build")))return[]
    const allowed=[realpathSync(root)]
    const installed="/opt/jazu/runtime/resources/app"
    if(process.platform==="linux"&&existsSync(installed))allowed.push(realpathSync(installed))
    const inspect=(file:string)=>{
        const actual=realpathSync(file),boundary=allowed.find(base=>actual===base||actual.startsWith(base+sep))
        if(!boundary||relative(boundary,actual).split(/[\\/]/).some(private_name))throw Error("Program artifacts must stay inside their public runtime")
        return lstatSync(actual)
    }
    const files:string[]=[]
    for(const name of readdirSync(join(root,"build"))){
        if(name.startsWith(".")||private_name(name)||/[\x00-\x1f]/.test(name))continue
        const directory=join(root,"build",name);if(!inspect(directory).isDirectory())continue
        for(const file of readdirSync(directory))if(!private_name(file)&&!/[\x00-\x1f]/.test(file)&&inspect(join(directory,file)).isFile())files.push(`build/${name}/${file}`)
    }
    return files
}
export function copy_programs(source:string,destination:string):void{
    const boundary=realpathSync(destination)
    for(const name of program_files(source)){
        const target=join(destination,name);mkdirSync(dirname(target),{recursive:true})
        const parent=realpathSync(dirname(target))
        if(!parent.startsWith(boundary+sep)||existsSync(target)&&lstatSync(target).isSymbolicLink())throw Error("The program destination escapes its application checkout")
        copyFileSync(join(source,name),target)
    }
}
