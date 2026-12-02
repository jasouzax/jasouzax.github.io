import type { Deployment_Config } from "../../../shared/nodes.ts"
import type { Command } from "./update.ts"
export async function service_operation(d:Deployment_Config,action:"stop"|"restart",run:Command,cwd:string):Promise<void>{
    const init=d.init??"systemd"
    const args=init==="openrc"?["rc-service",d.service!,action]:init==="runit"?["sv",action==="stop"?"down":action,`${d.runit_directory??"/var/service"}/${d.service!}`]:["systemctl",...(d.service_scope==="user"?["--user"]:[]),action,d.service!]
    if(process.getuid?.()!==0&&d.service_scope!=="user")await run("sudo",["-n",...args],cwd)
    else await run(args[0],args.slice(1),cwd)
}
export async function service_active(d:Deployment_Config,run:Command,cwd:string):Promise<boolean>{
    try {
        if(d.init==="openrc"){await run("rc-service",[d.service!,"status"],cwd);return true}
        if(d.init==="runit")return(await run("sv",["status",`${d.runit_directory??"/var/service"}/${d.service!}`],cwd)).startsWith("run:")
        return await run("systemctl",[...(d.service_scope==="user"?["--user"]:[]),"is-active",d.service!],cwd)==="active"
    } catch {return false}
}
