/* Serialize workspace builds and provider staging shared by simultaneous node enrollment tasks. */
import { closeSync,mkdirSync,openSync,unlinkSync,writeFileSync } from "node:fs"
import { join } from "node:path"
export async function with_cloud_lock<T>(root:string,run:()=>Promise<T>,timeout_ms=30*60_000):Promise<T>{
    const directory=join(root,".cache");mkdirSync(directory,{recursive:true})
    const lock=join(directory,"cloud-operation.lock"),deadline=Date.now()+timeout_ms;let handle:number|undefined
    while(handle===undefined){
        try{handle=openSync(lock,"wx",0o600)}catch(error){if((error as NodeJS.ErrnoException).code!=="EEXIST")throw error;if(Date.now()>=deadline)throw Error("Another cloud operation holds this workspace's lock; inspect it before retrying");await new Promise(resolve=>setTimeout(resolve,200))}
    }
    try{writeFileSync(handle,JSON.stringify({pid:process.pid})+"\n");return await run()}finally{closeSync(handle);unlinkSync(lock)}
}
