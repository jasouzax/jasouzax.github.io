/* A queued enrollment may acquire the lock after another task appended generated values. */
import { existsSync,readFileSync } from "node:fs"
import { parseEnv } from "node:util"
import { action_def } from "../../cli/registry.ts"
export function refresh_cloud_environment(file:string|undefined,environment:NodeJS.ProcessEnv=process.env):void{
    if(!file||!existsSync(file))return
    const allowed=action_def("cloud").env
    for(const [key,value]of Object.entries(parseEnv(readFileSync(file,"utf8"))))if(environment[key]===undefined&&allowed.some(name=>name.endsWith("*")?key.startsWith(name.slice(0,-1)):key===name))environment[key]=value
}
