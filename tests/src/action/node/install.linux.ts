/* Run only inside the disposable provisioning-proof container; this creates synthetic boot-service files. */
import assert from "node:assert/strict"
import { mkdirSync,mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,statSync } from "node:fs"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { install_node, type Install_Request } from "../../../../src/action/node/install.ts"
import { command, type Command } from "../../../../src/action/node/update.ts"
import { node_secrets } from "../../../../src/action/node/secrets.ts"
export async function proof() {
    assert.equal(process.getuid?.(),0)
    assert.equal(process.env.JAZU_DISPOSABLE_PROVISION_PROOF,"1")
    const root=mkdtempSync("/tmp/jazu-install-fixture-"),source=join(root,"source"),staging=mkdtempSync("/tmp/jazu-provision.AB")
    const git=(...args:string[])=>execFileSync("git",args,{cwd:source,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim()
    mkdirSync(join(source,"src"),{recursive:true});mkdirSync(join(root,"content"))
    writeFileSync(join(source,"package.json"),JSON.stringify({name:"synthetic-node",version:"1.0.0",private:true,scripts:{postinstall:"node src/verify.cjs"}}))
    writeFileSync(join(source,"package-lock.json"),JSON.stringify({name:"synthetic-node",version:"1.0.0",lockfileVersion:3,packages:{"":{name:"synthetic-node",version:"1.0.0",hasInstallScript:true}}}))
    writeFileSync(join(source,"src/verify.cjs"),`const fs=require('node:fs');if(process.env.SERVER_SSH||process.env.CLOUDFLARE_API_TOKEN||fs.existsSync('../site/.env'))throw Error('private environment reached dependency install');`)
    writeFileSync(join(source,"src/main.ts"),`const fs=require('node:fs');if(process.env.SERVER_SSH||fs.existsSync('.env'))throw Error('private environment reached initial build');fs.mkdirSync('dist');fs.writeFileSync('dist/index.html','synthetic build');`)
    writeFileSync(join(root,"content/page.md"),"synthetic content")
    git("init","-b","staging");git("config","user.name","Test");git("config","user.email","test@example.invalid");git("add",".");git("commit","-m","feat: synthetic source")
    const commit=git("rev-parse","HEAD");git("bundle","create",join(staging,"source.bundle"),"refs/heads/staging")
    execFileSync("tar",["-cf",join(staging,"content.tar"),"-C",root,"content"])
    const checksums=Object.fromEntries(["source.bundle","content.tar"].map(name=>[name,createHash("sha256").update(readFileSync(join(staging,name))).digest("hex")]))
    const secrets=node_secrets(["repo"],{SERVER_AGENT_SECRET:"a".repeat(32),ORIGIN_HMAC_SECRET:"b".repeat(32)})
    const request=(id:string):Install_Request=>({node:{id,roles:["repo"],deployment:{method:"script",directory:`/opt/jazu/nodes/${id}/code`,site_directory:`/opt/jazu/nodes/${id}/site`,branch:"staging",service:`jazu-${id}`,init:"systemd"}},staging,commit,checksums,secrets,remote:"https://synthetic.invalid/source.git",config:{title:"Synthetic site"}})
    const calls:string[][]=[]
    const run:Command=async(file,args,cwd,env)=>{calls.push([file,...args]);if(file==="systemctl"){if(args.includes("jazu-proof-fail")&&args.includes("enable"))throw Error("synthetic startup failure");return args.includes("is-active")?"active":""}return command(file,args,cwd,env)}
    process.env.SERVER_SSH="synthetic-private-access";process.env.CLOUDFLARE_API_TOKEN="synthetic-private-provider"
    try {
        const result=await install_node(request("proof-install"),run,{minimum_mib:0});assert(result.active)
        const home="/opt/jazu/nodes/proof-install"
        assert.equal(readFileSync(home+"/site/content/page.md","utf8"),"synthetic content")
        assert(existsSync(home+"/site/dist/index.html"));assert.equal(statSync(home+"/site/.env").mode&0o777,0o600)
        assert.equal(readFileSync(home+"/site/.env","utf8"),secrets+`JAZU_NODE_ID=proof-install\nJAZU_ENGINE_BRANCH=staging\nJAZU_SERVER_CONFIG=${home}/site/.server/server.json\n`)
        assert.equal(execFileSync("su",["-s","/bin/sh","-c",`git -C ${home}/code status --porcelain --untracked-files=no`,"jazu"],{encoding:"utf8"}),"")
        await assert.rejects(install_node(request("proof-install"),run,{minimum_mib:0}),/already exists/)
        await assert.rejects(install_node(request("proof-fail"),run,{minimum_mib:0}),/rolled back/)
        assert(!existsSync("/opt/jazu/nodes/proof-fail"));assert(!existsSync("/etc/systemd/system/jazu-proof-fail.service"))
        assert(calls.some(call=>call[0]==="systemctl"&&call.includes("disable")&&call.includes("jazu-proof-fail")))
        console.log(JSON.stringify({script_install:true,content_preserved:true,private_env_scoped:true,build_as_jazu:true,source_clean:true,failed_start_rolled_back:true}))
    } finally {
        for(const id of ["proof-install","proof-fail"]){rmSync(`/opt/jazu/nodes/${id}`,{recursive:true,force:true});rmSync(`/etc/systemd/system/jazu-${id}.service`,{force:true})}
        rmSync(root,{recursive:true,force:true});rmSync(staging,{recursive:true,force:true})
    }
}
