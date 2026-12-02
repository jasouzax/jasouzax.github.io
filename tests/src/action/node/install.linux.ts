/* Run only inside the disposable provisioning-proof container; this creates synthetic boot-service files. */
import assert from "node:assert/strict"
import { mkdirSync,mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,statSync } from "node:fs"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { install_node, type Install_Request } from "../../../../src/action/node/install.ts"
import { command,bootstrap_program,type Command } from "../../../../src/action/node/update.ts"
import { node_secrets,node_environment } from "../../../../src/action/node/secrets.ts"
import { manage_executable } from "../../../../src/action/node/executable.ts"
import { install_tunnel } from "../../../../src/action/node/tunnel.ts"
import type { Tunnel_Release } from "../../../../src/action/node/tunnel_release.ts"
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
    writeFileSync(join(source,"src/main.ts"),`const fs=require('node:fs');const program=fs.existsSync(__dirname+'/BUILD.json')?__dirname+'/runtime/resources/app/build/tool/tool.wasm':__dirname+'/../build/tool/tool.wasm';if(!fs.existsSync(program))throw Error('Missing ready program input');if(process.env.SERVER_SSH||process.env.CLOUDFLARE_API_TOKEN)throw Error('private environment reached site build');fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/index.html','synthetic build');fs.writeFileSync('dist/version.txt',fs.existsSync(__dirname+'/BUILD.json')?JSON.parse(fs.readFileSync(__dirname+'/BUILD.json')).version:'script');`)
    mkdirSync(join(source,"src/action/build"),{recursive:true})
    writeFileSync(join(source,"src/action/build/native.ts"),`import fs from 'node:fs';import path from 'node:path';import{execFileSync}from'node:child_process';export async function native_build(root){const artifact=path.join(root,'native-artifact');fs.mkdirSync(artifact,{recursive:true});fs.copyFileSync('src/main.ts',path.join(artifact,'runtime-main.cjs'));fs.mkdirSync(path.join(artifact,'runtime/resources/app/build/tool'),{recursive:true});fs.copyFileSync('build/tool/tool.wasm',path.join(artifact,'runtime/resources/app/build/tool/tool.wasm'));fs.writeFileSync(path.join(artifact,'jazu'),'#!/bin/sh\\nexec node "$(dirname "$0")/runtime-main.cjs" "$@"\\n',{mode:0o755});fs.writeFileSync(path.join(artifact,'BUILD.json'),JSON.stringify({platform:process.platform,arch:process.arch,version:JSON.parse(fs.readFileSync('package.json')).version,source:{commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()}}));return artifact}`)
    writeFileSync(join(root,"content/page.md"),"synthetic content")
    git("init","-b","staging");git("config","user.name","Test");git("config","user.email","test@example.invalid");git("add",".");git("commit","-m","feat: synthetic source")
    const commit=git("rev-parse","HEAD");git("bundle","create",join(staging,"source.bundle"),"refs/heads/staging")
    execFileSync("tar",["-cf",join(staging,"content.tar"),"-C",root,"content"])
    const programs=join(root,"program-inputs");mkdirSync(join(programs,"build/tool"),{recursive:true});writeFileSync(join(programs,"build/tool/tool.wasm"),"synthetic ready program")
    execFileSync("tar",["-cf",join(staging,"programs.tar"),"-C",programs,"build"])
    const checksums=Object.fromEntries(["source.bundle","content.tar","programs.tar"].map(name=>[name,createHash("sha256").update(readFileSync(join(staging,name))).digest("hex")]))
    const secrets=node_secrets(["repo"],{SERVER_AGENT_SECRET:"a".repeat(32),ORIGIN_HMAC_SECRET:"b".repeat(32)})
    const request=(id:string):Install_Request=>({node:{id,roles:["repo"],deployment:{method:"script",directory:`/opt/jazu/nodes/${id}/code`,site_directory:`/opt/jazu/nodes/${id}/site`,env_file:`/opt/jazu/nodes/${id}/site/.env`,branch:"staging",service:`jazu-${id}`,init:"systemd"}},staging,commit,checksums,secrets,remote:"https://synthetic.invalid/source.git",config:{title:"Synthetic site"}})
    const calls:string[][]=[]
    let fail_restart=false
    const run:Command=async(file,args,cwd,env)=>{calls.push([file,...args]);if(file==="systemctl"){if(args.includes("jazu-proof-fail")&&args.includes("enable"))throw Error("synthetic startup failure");if(fail_restart&&args.includes("restart")){fail_restart=false;throw Error("synthetic restart failure")}return args.includes("is-active")?"active":""}return command(file,args,cwd,env)}
    process.env.SERVER_SSH="synthetic-private-access";process.env.CLOUDFLARE_API_TOKEN="synthetic-private-provider"
    try {
        const result=await install_node(request("proof-install"),run,{minimum_mib:0,health:async()=>true});assert(result.active)
        const home="/opt/jazu/nodes/proof-install"
        assert.equal(readFileSync(home+"/site/content/page.md","utf8"),"synthetic content")
        assert(existsSync(home+"/site/dist/index.html"));assert.equal(statSync(home+"/site/.env").mode&0o777,0o600)
        assert.equal(readFileSync(home+"/code/build/tool/tool.wasm","utf8"),"synthetic ready program")
        assert.equal(readFileSync(home+"/site/.env","utf8"),node_environment({...request("proof-install").node,deployment:{...request("proof-install").node.deployment!,http_port:result.http_port}},secrets))
        assert.equal(execFileSync("su",["-s","/bin/sh","-c",`git -C ${home}/code status --porcelain --untracked-files=no`,"jazu"],{encoding:"utf8"}),"")
        await assert.rejects(install_node(request("proof-install"),run,{minimum_mib:0,health:async()=>true}),/already exists/)
        await assert.rejects(install_node(request("proof-fail"),run,{minimum_mib:0}),/rolled back/)
        assert(!existsSync("/opt/jazu/nodes/proof-fail"));assert(!existsSync("/etc/systemd/system/jazu-proof-fail.service"))
        assert(calls.some(call=>call[0]==="systemctl"&&call.includes("disable")&&call.includes("jazu-proof-fail")))
        const binary=Buffer.from("#!/bin/sh\nexit 0\n"),release:Tunnel_Release={version:"2099.1.0",architecture:process.arch as "x64"|"arm64",url:`https://github.com/cloudflare/cloudflared/releases/download/2099.1.0/cloudflared-linux-${process.arch==="x64"?"amd64":"arm64"}`,sha256:createHash("sha256").update(binary).digest("hex")}
        const connector:Command=async(file,args,cwd,env)=>{if(file==="curl"){writeFileSync(args[args.indexOf("-o")+1],binary);return ""}return run(file,args,cwd,env)}
        const tunnel={node:request("proof-install").node,token:"synthetic.connector-token",release}
        assert((await install_tunnel(tunnel,connector,{wait:async()=>{}})).tunnel)
        const token_file="/etc/jazu/nodes/proof-install/tunnel-token",unit_file="/etc/systemd/system/jazu-proof-install-tunnel.service",unit=readFileSync(unit_file,"utf8")
        assert(!unit.includes(tunnel.token));assert.match(unit,/--token-file/);assert.equal(statSync(token_file).mode&0o777,0o600)
        writeFileSync(unit_file,unit+"\n# synthetic manual edit\n")
        await assert.rejects(install_tunnel(tunnel,connector,{wait:async()=>{}}),/existing edits/)
        assert.match(readFileSync(unit_file,"utf8"),/manual edit/);writeFileSync(unit_file,unit)
        fail_restart=true
        await assert.rejects(install_tunnel({...tunnel,token:"synthetic.changed-token"},connector,{wait:async()=>{}}),/previous service and token were restored/)
        assert.equal(readFileSync(token_file,"utf8"),tunnel.token+"\n");assert.equal(readFileSync(unit_file,"utf8"),unit)
        console.log(JSON.stringify({synthetic_connector_install:true,connector_token_off_argv:true,service_edits_preserved:true,failed_token_refresh_rolled_back:true}))
        const executable=request("proof-exe");executable.node.deployment!.method="exe"
        await install_node(executable,run,{minimum_mib:0,health:async()=>true,wait:async()=>{}})
        const exe_home="/opt/jazu/nodes/proof-exe"
        assert(!existsSync(exe_home+"/code/src"));assert(existsSync(exe_home+"/code/objects"));assert(existsSync(exe_home+"/application/jazu"))
        await command("chmod",["755",root],"/");await command("chown",["-R","jazu:jazu",source],"/")
        const su=(command_text:string)=>command("su",["-s","/bin/sh","-c",command_text,"jazu"],source)
        await su(`git -C ${exe_home}/code remote set-url origin '${source}'`)
        const manifest=JSON.parse(readFileSync(join(source,"package.json"),"utf8"));manifest.version="2.0.0";writeFileSync(join(source,"package.json"),JSON.stringify(manifest));git("commit","-am","feat: synthetic update")
        await command("chown",["-R","jazu:jazu",source],"/")
        executable.node.roles=["repo","pipeline"]
        const updated=await manage_executable({node:executable.node,operation:"update"},run,{minimum_mib:0,health:async()=>true,wait:async()=>{}})
        assert.equal(readFileSync(exe_home+"/site/dist/version.txt","utf8"),"2.0.0");assert.equal(readFileSync(exe_home+"/application/runtime/resources/app/build/tool/tool.wasm","utf8"),"synthetic ready program");assert.equal(updated.version,"2.0.0");assert.equal(updated.commit,git("rev-parse","HEAD"))
        assert(existsSync(exe_home+"/site/.server/engine/src/main.ts"));assert.equal(JSON.parse(readFileSync(exe_home+"/site/.server/server.json","utf8")).site.dir,exe_home+"/site/.server/engine")
        manifest.version="3.0.0";writeFileSync(join(source,"package.json"),JSON.stringify(manifest));git("commit","-am","feat: synthetic failed update");await command("chown",["-R","jazu:jazu",source],"/")
        fail_restart=true
        await assert.rejects(manage_executable({node:executable.node,operation:"update"},run,{minimum_mib:0,health:async()=>true,wait:async()=>{}}),/previous application and configuration were restored/)
        assert.equal(JSON.parse(readFileSync(exe_home+"/application/BUILD.json","utf8")).version,"2.0.0");assert.equal(readFileSync(exe_home+"/site/dist/version.txt","utf8"),"2.0.0")
        assert.equal((await manage_executable({node:executable.node,operation:"status"},run)).commit,updated.commit)
        assert.equal(execFileSync("su",["-s","/bin/sh","-c",`git -C ${exe_home}/site/.server/engine rev-parse HEAD`,"jazu"],{encoding:"utf8"}).trim(),updated.commit)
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
        assert((await install_node(container,docker,{minimum_mib:0,health:async()=>true,wait:async()=>{},transfer:async(root,_context,_loader,_allowed,destination)=>{assert.equal(root,"/opt/jazu/nodes/proof-container/site");assert(destination?.args.at(-1)?.endsWith(":/site/site"))}})).active)
        assert(containers.get("jazu-proof-container"));assert.equal(readFileSync("/opt/jazu/nodes/proof-container/site/content/page.md","utf8"),"synthetic content")
        assert(calls.some(call=>call.includes("type=volume,src=jazu-proof-container-state,dst=/site/site/.server")))
        const preexisting=request("proof-preexisting");preexisting.node.deployment!.method="container";preexisting.node.deployment!.container="jazu-proof-preexisting";delete preexisting.node.deployment!.service
        existing_volumes="jazu-proof-preexisting-state\n"
        await assert.rejects(install_node(preexisting,docker,{minimum_mib:0}),/Storage for this node name already exists/)
        assert(!existsSync("/opt/jazu/nodes/proof-preexisting"))
        const onion="a".repeat(56)+".onion",loader=join(root,"loader")
        for(const name of ["code","site","programs","modules"])mkdirSync(join(loader,name),{recursive:true})
        mkdirSync(join(root,onion));writeFileSync(join(root,onion,"hostname"),onion+"\n",{mode:0o600});writeFileSync(join(root,onion,"hs_ed25519_secret_key"),"synthetic onion identity",{mode:0o600})
        for(const name of ["/tmp/onion.tar","/tmp/proof-source.bundle","/tmp/proof-node-site.json"])assert(!existsSync(name))
        execFileSync("tar",["-cf","/tmp/onion.tar","-C",root,onion]);await command("chmod",["600","/tmp/onion.tar"],"/")
        const fs=await import("node:fs");fs.copyFileSync(join(staging,"source.bundle"),"/tmp/proof-source.bundle");writeFileSync("/tmp/proof-node-site.json",JSON.stringify({title:"Synthetic loader"}))
        await command("chown",["-R","jazu:jazu",loader],"/")
        const tor_node={...request("proof-loader").node,serve:{onion,static:true}}
        execFileSync(process.execPath,["--input-type=module","-e",bootstrap_program(tor_node,"https://synthetic.invalid/source.git",{root:join(loader,"code"),site:join(loader,"site"),config:"/tmp/proof-node-site.json",bundle:"/tmp/proof-source.bundle",checkout:join(loader,"checkout"),programs:join(loader,"programs"),modules:join(loader,"modules")})],{env:{PATH:process.env.PATH,HOME:"/home/jazu"},stdio:"pipe"})
        const key=join(loader,"site",onion,"hs_ed25519_secret_key")
        assert.equal(readFileSync(key,"utf8"),"synthetic onion identity");assert.equal(statSync(key).mode&0o777,0o600);assert.equal(statSync(key).uid,Number(execFileSync("id",["-u","jazu"],{encoding:"utf8"}).trim()))
        assert(!existsSync("/tmp/onion.tar"))
        console.log(JSON.stringify({script_install:true,content_preserved:true,private_env_scoped:true,build_as_jazu:true,source_clean:true,failed_start_rolled_back:true}))
        console.log(JSON.stringify({synthetic_executable_install:true,source_reduced_to_bare_git:true,executable_update:true,failed_executable_update_rolled_back:true}))
        console.log(JSON.stringify({simulated_container_install:true,container_authored_site_separate:true,existing_volumes_refused:true}))
        console.log(JSON.stringify({private_onion_loader:true,loader_drops_root_before_extracting:true,executable_pipeline_checkout:true,pipeline_checkout_rollback:true,ready_program_assets:true,site_output_rollback:true}))
    } finally {
        for(const id of ["proof-install","proof-fail","proof-exe","proof-container","proof-preexisting"]){rmSync(`/opt/jazu/nodes/${id}`,{recursive:true,force:true});rmSync(`/etc/systemd/system/jazu-${id}.service`,{force:true})}
        rmSync("/etc/systemd/system/jazu-proof-install-tunnel.service",{force:true});rmSync("/etc/jazu/nodes/proof-install",{recursive:true,force:true});rmSync(`/opt/jazu/toolchain/cloudflared-2099.1.0-${process.arch}`,{force:true})
        for(const name of ["/tmp/onion.tar","/tmp/proof-source.bundle","/tmp/proof-node-site.json"])rmSync(name,{force:true})
        rmSync(root,{recursive:true,force:true});rmSync(staging,{recursive:true,force:true})
    }
}
