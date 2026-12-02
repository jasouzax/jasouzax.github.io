/* Parallel node tasks share one short, atomic public-catalog transaction. */
import { closeSync,existsSync,lstatSync,openSync,readFileSync,renameSync,unlinkSync,writeFileSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { validate_nodes,type Node_Config } from "../../../shared/nodes.ts"
export async function mutate_node_catalog(file:string,edit:(nodes:Node_Config[])=>Node_Config[]):Promise<Node_Config[]>{
    const lock=file+".jazu-nodes.lock";let handle:number|undefined
    for(let attempt=0;attempt<100;attempt++){try{handle=openSync(lock,"wx",0o600);break}catch(error){if((error as NodeJS.ErrnoException).code!=="EEXIST")throw error;await new Promise(resolve=>setTimeout(resolve,50))}}
    if(handle===undefined)throw Error("Another operation is updating the node catalog")
    const temporary=file+".jazu-"+randomUUID()
    try{
        if(!lstatSync(file).isFile()||lstatSync(file).isSymbolicLink())throw Error("The node catalog requires a regular config.json file")
        const config=JSON.parse(readFileSync(file,"utf8"));validate_nodes(config.servers??[])
        const nodes=edit(config.servers??[]);validate_nodes(nodes);config.servers=nodes
        writeFileSync(temporary,JSON.stringify(config,null,2)+"\n",{mode:lstatSync(file).mode&0o777,flag:"wx"});renameSync(temporary,file);return nodes
    }finally{if(existsSync(temporary))unlinkSync(temporary);closeSync(handle);unlinkSync(lock)}
}
export async function persist_node_roles(file:string,id:string,roles:string[]):Promise<Node_Config>{
    let selected:Node_Config|undefined
    await mutate_node_catalog(file,nodes=>{if(!nodes.some(node=>node.id===id))throw Error("The selected node disappeared from the catalog");return nodes.map(node=>node.id===id?(selected={...node,roles}):node)})
    if(!selected)throw Error("The selected node disappeared from the catalog")
    return selected
}
