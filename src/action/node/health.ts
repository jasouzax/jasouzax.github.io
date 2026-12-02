import { sign_origin } from "../../../shared/sign.ts"
import type { Node_Config } from "../../../shared/nodes.ts"
export async function node_health(node:Node_Config,url:string,secret:string,options:{commit?:string,request?:typeof fetch,headers?:Record<string,string>}={}):Promise<boolean>{
    try{
        const request=new Request(url),headers=await sign_origin(request,secret,"node-management")
        for(const [name,value]of Object.entries(options.headers??{}))headers.set(name,value)
        const response=await(options.request??fetch)(url,{headers,signal:AbortSignal.timeout(2000),redirect:"error"})
        if(response.status!==200){await response.body?.cancel();return false}
        const info=await response.json() as {id?:string,commit?:string,roles?:string[],ready?:boolean}
        return info.id===node.id&&info.ready===true&&(!options.commit||info.commit===options.commit)&&Array.isArray(info.roles)&&JSON.stringify(info.roles.toSorted())===JSON.stringify(node.roles.toSorted())
    }catch{return false}
}
