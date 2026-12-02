import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync,rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { inspect_tunnel_nodes,managed_tunnel_nodes,provision_tunnel_nodes } from "../../../../src/action/cloud/nodes.ts"
import type { site_config } from "../../../../shared/config.ts"
import type { Node_Config } from "../../../../shared/nodes.ts"
test("cloud enrollment selects managed HTTP nodes, uses each private target and transmits only that node's token",async()=>{
    const root=mkdtempSync(join(tmpdir(),"jazu-cloud-nodes-")),node=(id:string):Node_Config=>({id,roles:["repo"],deployment:{method:"script",directory:`/opt/jazu/nodes/${id}/code`,site_directory:`/opt/jazu/nodes/${id}/site`,branch:"staging",service:`jazu-${id}`,init:"systemd",http_port:42000}})
    const config={servers:[node("first"),node("second"),{id:"legacy",roles:["repo"]},{id:"headless",roles:[]}]} as site_config
    const env={SERVER_SSH_FIRST:"owner:SYNTHETIC_FIRST_SSH@first.invalid",SERVER_SSH_SECOND:"owner:SYNTHETIC_SECOND_SSH@second.invalid",SERVER_TUNNEL_TOKEN_FIRST:"synthetic-first-token",SERVER_TUNNEL_TOKEN_SECOND:"synthetic-second-token"}
    let releases=0,executed=0
    try{
        assert.equal(managed_tunnel_nodes(config).length,2)
        const nodes=await inspect_tunnel_nodes(root,config,env,{shell:async(node,target,_program,privileged)=>{assert.equal(target?.host,node.id+".invalid");return privileged?"privileged=true\n":"platform=linux\narchitecture=arm64\nmanager=apt-get\ninit=systemd\nroot=1000\n"},release:async architecture=>{releases++;return {version:"2026.11.0",architecture,url:"https://github.com/cloudflare/cloudflared/releases/download/2026.11.0/cloudflared-linux-arm64",sha256:"a".repeat(64)}}})
        assert.equal(releases,1)
        await provision_tunnel_nodes(nodes,env,{execute:async(node,target,program)=>{executed++;assert.equal(target?.host,node.id+".invalid");assert(program.includes(`synthetic-${node.id}-token`));assert(!program.includes("SYNTHETIC_FIRST_SSH"));assert(!program.includes("SYNTHETIC_SECOND_SSH"));assert(!program.includes(node.id==="first"?env.SERVER_TUNNEL_TOKEN_SECOND:env.SERVER_TUNNEL_TOKEN_FIRST));return JSON.stringify({result:{id:node.id,tunnel:true}})}})
        assert.equal(executed,2)
        await assert.rejects(provision_tunnel_nodes(nodes,{}),/did not return the connector token/)
    }finally{rmSync(root,{recursive:true,force:true})}
})
