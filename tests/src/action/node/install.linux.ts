/* Run only inside the disposable provisioning-proof container; this creates synthetic boot-service files. */
import assert from "node:assert/strict"
import { mkdirSync,mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,statSync } from "node:fs"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { install_node, type Install_Request } from "../../../../src/action/node/install.ts"
import { command, type Command } from "../../../../src/action/node/update.ts"
import { node_secrets } from "../../../../src/action/node/secrets.ts"
import { manage_executable } from "../../../../src/action/node/executable.ts"
export async function proof() {
    assert.equal(process.getuid?.(),0)
    assert.equal(process.env.JAZU_DISPOSABLE_PROVISION_PROOF,"1")
    const root=mkdtempSync("/tmp/jazu-install-fixture-"),source=join(root,"source"),staging=mkdtempSync("/tmp/jazu-provision.AB")
    const git=(...args:string[])=>execFileSync("git",["-c",`safe.directory=${source}`,...args],{cwd:source,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim()
    mkdirSync(join(source,"src"),{recursive:true});mkdirSync(join(root,"content"))
    writeFileSync(join(source,"package.json"),JSON.stringify({name:"synthetic-node",version:"1.0.0",private:true,scripts:{postinstall:"node src/verify.cjs"}}))
    writeFileSync(join(source,"package-lock.json"),JSON.stringify({name:"synthetic-node",version:"1.0.0",lockfileVersion:3,packages:{"":{name:"synthetic-node",version:"1.0.0",hasInstallScript:true}}}))
    for(const name of ["Dockerfile","tsconfig.json",".dockerignore"])writeFileSync(join(source,name),name==="Dockerfile"?"ARG NODE_IMAGE=node:24-bookworm-slim\n":"{}")
    writeFileSync(join(source,"src/verify.cjs"),`const fs=require('node:fs');if(process.env.SERVER_SSH||process.env.CLOUDFLARE_API_TOKEN||fs.existsSync('../site/.env'))throw Error('private environment reached dependency install');`)
    writeFileSync(join(source,"src/main.ts"),`const fs=require('node:fs');if(process.env.SERVER_SSH||fs.existsSync('.env')&&!fs.existsSync('dist'))throw Error('private environment reached initial build');fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/index.html','synthetic build');`)
    mkdirSync(join(source,"src/action/build"),{recursive:true})
    writeFileSync(join(source,"src/action/build/native.ts"),`import fs from 'node:fs';import path from 'node:path';import{execFileSync}from'node:child_process';export async function native_build(root){const artifact=path.join(root,'native-artifact');fs.mkdirSync(artifact,{recursive:true});fs.copyFileSync('src/main.ts',path.join(artifact,'runtime-main.cjs'));fs.writeFileSync(path.join(artifact,'jazu'),'#!/bin/sh\\nexec node "$(dirname "$0")/runtime-main.cjs" "$@"\\n',{mode:0o755});fs.writeFileSync(path.join(artifact,'BUILD.json'),JSON.stringify({platform:process.platform,arch:process.arch,version:JSON.parse(fs.readFileSync('package.json')).version,source:{commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()}}));return artifact}`)
    writeFileSync(join(root,"content/page.md"),"synthetic content")
    git("init","-b","staging");git("config","user.name","Test");git("config","user.email","test@example.invalid");git("add",".");git("commit","-m","feat: synthetic source")
    const commit=git("rev-parse","HEAD");git("bundle","create",join(staging,"source.bundle"),"refs/heads/staging")
    execFileSync("tar",["-cf",join(staging,"content.tar"),"-C",root,"content"])
    const checksums=Object.fromEntries(["source.bundle","content.tar"].map(name=>[name,createHash("sha256").update(readFileSync(join(staging,name))).digest("hex")]))
    const secrets=node_secrets(["repo"],{SERVER_AGENT_SECRET:"a".repeat(32),ORIGIN_HMAC_SECRET:"b".repeat(32)})
    const request=(id:string):Install_Request=>({node:{id,roles:["repo"],deployment:{method:"script",directory:`/opt/jazu/nodes/${id}/code`,site_directory:`/opt/jazu/nodes/${id}/site`,env_file:`/opt/jazu/nodes/${id}/site/.env`,branch:"staging",service:`jazu-${id}`,init:"systemd"}},staging,commit,checksums,secrets,remote:"https://synthetic.invalid/source.git",config:{title:"Synthetic site"}})
    const calls:string[][]=[]
    let fail_restart=false
    const run:Command=async(file,args,cwd,env)=>{calls.push([file,...args]);if(file==="systemctl"){if(args.includes("jazu-proof-fail")&&args.includes("enable"))throw Error("synthetic startup failure");if(fail_restart&&args.includes("restart")){fail_restart=false;throw Error("synthetic restart failure")}return args.includes("is-active")?"active":""}return command(file,args,cwd,env)}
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
        const executable=request("proof-exe");executable.node.deployment!.method="exe"
        await install_node(executable,run,{minimum_mib:0,wait:async()=>{}})
        const exe_home="/opt/jazu/nodes/proof-exe"
        assert(!existsSync(exe_home+"/code/src"));assert(existsSync(exe_home+"/code/objects"));assert(existsSync(exe_home+"/application/jazu"))
        await command("chmod",["755",root],"/");await command("chown",["-R","jazu:jazu",source],"/")
        const su=(command_text:string)=>command("su",["-s","/bin/sh","-c",command_text,"jazu"],source)
        await su(`git -C ${exe_home}/code remote set-url origin '${source}'`)
        const manifest=JSON.parse(readFileSync(join(source,"package.json"),"utf8"));manifest.version="2.0.0";writeFileSync(join(source,"package.json"),JSON.stringify(manifest));git("commit","-am","feat: synthetic update")
        await command("chown",["-R","jazu:jazu",source],"/")
        const updated=await manage_executable({node:executable.node,operation:"update"},run,{minimum_mib:0,wait:async()=>{}})
        assert.equal(updated.version,"2.0.0");assert.equal(updated.commit,git("rev-parse","HEAD"))
        manifest.version="3.0.0";writeFileSync(join(source,"package.json"),JSON.stringify(manifest));git("commit","-am","feat: synthetic failed update");await command("chown",["-R","jazu:jazu",source],"/")
        fail_restart=true
        await assert.rejects(manage_executable({node:executable.node,operation:"update"},run,{minimum_mib:0,wait:async()=>{}}),/previous application and configuration were restored/)
        assert.equal(JSON.parse(readFileSync(exe_home+"/application/BUILD.json","utf8")).version,"2.0.0")
        assert.equal((await manage_executable({node:executable.node,operation:"status"},run)).commit,updated.commit)
        assert(!existsSync(exe_home+"/code/jazu-update.lock"))
        const containers=new Map<string,boolean>();let existing_volumes=""
        const docker:Command=async(file,args,cwd,env)=>{
            if(file!=="docker")return run(file,args,cwd,env)
            calls.push([file,...args]);const last=args.at(-1)!
            if(args[0]==="version")return "1"
            if(args[0]==="info")return "true"
            if(args[0]==="volume")return existing_volumes
            if(args[0]==="inspect"){if(!containers.has(last))throw Error("not found");return args.includes("{{.State.Running}}")?String(containers.get(last)):"synthetic-image"}
            if(args[0]==="create"){containers.set(args[args.indexOf("--name")+1],false);return "synthetic-created"}
            if(args[0]==="build"||args[0]==="cp")return ""
            if(args[0]==="start"){containers.set(last,true);return ""}
            if(args[0]==="stop"){containers.set(last,false);return ""}
            if(args[0]==="rm"){containers.delete(last);return ""}
            throw Error("Unexpected synthetic Docker operation")
        }
        const container=request("proof-container");container.node.deployment!.method="container";container.node.deployment!.container="jazu-proof-container";delete container.node.deployment!.service
        assert((await install_node(container,docker,{minimum_mib:0,wait:async()=>{},transfer:async(root,_context,_loader,_allowed,destination)=>{assert.equal(root,"/opt/jazu/nodes/proof-container/site");assert(destination?.args.at(-1)?.endsWith(":/site/site"))}})).active)
        assert(containers.get("jazu-proof-container"));assert.equal(readFileSync("/opt/jazu/nodes/proof-container/site/content/page.md","utf8"),"synthetic content")
        assert(calls.some(call=>call.includes("type=volume,src=jazu-proof-container-state,dst=/site/site/.server")))
        const preexisting=request("proof-preexisting");preexisting.node.deployment!.method="container";preexisting.node.deployment!.container="jazu-proof-preexisting";delete preexisting.node.deployment!.service
        existing_volumes="jazu-proof-preexisting-state\n"
        await assert.rejects(install_node(preexisting,docker,{minimum_mib:0}),/Storage for this node name already exists/)
        assert(!existsSync("/opt/jazu/nodes/proof-preexisting"))
        console.log(JSON.stringify({script_install:true,content_preserved:true,private_env_scoped:true,build_as_jazu:true,source_clean:true,failed_start_rolled_back:true}))
        console.log(JSON.stringify({synthetic_executable_install:true,source_reduced_to_bare_git:true,executable_update:true,failed_executable_update_rolled_back:true}))
        console.log(JSON.stringify({simulated_container_install:true,container_authored_site_separate:true,existing_volumes_refused:true}))
    } finally {
        for(const id of ["proof-install","proof-fail","proof-exe","proof-container","proof-preexisting"]){rmSync(`/opt/jazu/nodes/${id}`,{recursive:true,force:true});rmSync(`/etc/systemd/system/jazu-${id}.service`,{force:true})}
        rmSync(root,{recursive:true,force:true});rmSync(staging,{recursive:true,force:true})
    }
}
