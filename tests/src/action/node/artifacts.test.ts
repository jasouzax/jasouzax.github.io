import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync,mkdirSync,writeFileSync,rmSync,existsSync,symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { execFileSync } from "node:child_process"
import { prepare_node_artifacts,package_native_artifact,add_onion_artifact,type Node_Artifacts } from "../../../../src/action/node/artifacts.ts"
test("provisioning archives preserve Git history and content while excluding untracked source and nested private settings",async()=>{
    const root=mkdtempSync(join(tmpdir(),"jazu-artifacts-")),source=join(root,"source"),site=join(root,"site"),clone=join(root,"clone")
    mkdirSync(source);mkdirSync(join(site,"content"),{recursive:true})
    const git=(cwd:string,...args:string[])=>execFileSync("git",args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim()
    try {
        git(source,"init","-b","staging");git(source,"config","user.name","Test");git(source,"config","user.email","test@example.invalid")
        writeFileSync(join(source,"code.txt"),"committed source");git(source,"add",".");git(source,"commit","-m","feat: synthetic source")
        writeFileSync(join(source,".env"),"SYNTHETIC_SECRET=never transfer");writeFileSync(join(source,"untracked.txt"),"not committed")
        writeFileSync(join(site,"content","page.md"),"public page");writeFileSync(join(site,"content",".env"),"SYNTHETIC_SECRET=never transfer")
        mkdirSync(join(source,"build/tool/vendor"),{recursive:true});writeFileSync(join(source,"build/tool/tool.wasm"),"synthetic public artifact");writeFileSync(join(source,"build/tool/.env"),"SYNTHETIC_PRIVATE=excluded");writeFileSync(join(source,"build/tool/vendor/source.c"),"vendor input")
        const artifacts=await prepare_node_artifacts(source,site,"staging")
        try {
            git(root,"clone","--branch","staging",artifacts.files[0].file,clone)
            assert.equal(git(clone,"rev-parse","HEAD"),artifacts.commit);assert(!existsSync(join(clone,".env")));assert(!existsSync(join(clone,"untracked.txt")))
            const names=execFileSync("tar",["-tf",artifacts.files[1].file],{encoding:"utf8"})
            assert.match(names,/content\/page.md/);assert(!names.includes(".env"));assert.equal(Object.keys(artifacts.checksums).length,3)
            const programs=execFileSync("tar",["-tf",artifacts.files.find(item=>item.name==="programs.tar")!.file],{encoding:"utf8"});assert.match(programs,/build\/tool\/tool.wasm/);assert(!programs.includes(".env"));assert(!programs.includes("vendor"))
        } finally {artifacts.dispose();assert(!existsSync(artifacts.directory))}
    } finally {rmSync(root,{recursive:true,force:true})}
})
test("explicit onion transfers include only the selected identity and authorized clients",async()=>{
    const root=mkdtempSync(join(tmpdir(),"jazu-onion-transfer-")),address="a".repeat(56)+".onion",directory=join(root,"artifacts")
    mkdirSync(join(root,address,"authorized_clients"),{recursive:true});mkdirSync(directory)
    writeFileSync(join(root,address,"hostname"),address+"\n");writeFileSync(join(root,address,"hs_ed25519_secret_key"),"synthetic onion identity")
    writeFileSync(join(root,address,"authorized_clients/owner.auth"),"synthetic client authorization");writeFileSync(join(root,address,".env"),"SYNTHETIC_PRIVATE=do-not-transfer")
    const artifacts:Node_Artifacts={directory,files:[],checksums:{},branch:"staging",commit:"a".repeat(40),dispose(){}}
    try{
        await add_onion_artifact(artifacts,root,address)
        const names=execFileSync("tar",["-tf",artifacts.files[0].file],{encoding:"utf8"})
        assert.match(names,/hs_ed25519_secret_key/);assert.match(names,/authorized_clients\/owner.auth/);assert(!names.includes(".env"))
        writeFileSync(join(root,address,"hostname"),"b".repeat(56)+".onion")
        await assert.rejects(add_onion_artifact(artifacts,root,address),/does not match/)
    }finally{rmSync(root,{recursive:true,force:true})}
})
test("native transfer archives retain dependencies, filter private files and reject external dependency links",async()=>{
    const root=mkdtempSync(join(tmpdir(),"jazu-native-transfer-")),application=join(root,"app"),directory=join(root,"artifacts"),outside=join(root,"outside")
    const artifacts:Node_Artifacts={directory,files:[],checksums:{},branch:"staging",commit:"a".repeat(40),dispose(){}}
    mkdirSync(join(application,"runtime/node_modules/synthetic"),{recursive:true});mkdirSync(directory);mkdirSync(outside)
    writeFileSync(join(application,"jazu"),"synthetic executable")
    writeFileSync(join(application,"BUILD.json"),JSON.stringify({platform:"linux",arch:"arm64",source:{commit:artifacts.commit}}))
    writeFileSync(join(application,"runtime/node_modules/synthetic/index.js"),"synthetic dependency")
    writeFileSync(join(application,"runtime/node_modules/synthetic/.env"),"SYNTHETIC_PRIVATE=excluded")
    try{
        assert.equal(await package_native_artifact(application,artifacts,{platform:"linux",architecture:"x64"}),false)
        assert.equal(await package_native_artifact(application,artifacts,{platform:"linux",architecture:"arm64"}),true)
        const names=execFileSync("tar",["-tf",artifacts.files[0].file],{encoding:"utf8"});assert.match(names,/node_modules\/synthetic\/index.js/);assert(!names.includes(".env"))
        symlinkSync(outside,join(application,"runtime/external"),process.platform==="win32"?"junction":"dir")
        await assert.rejects(package_native_artifact(application,artifacts,{platform:"linux",architecture:"arm64"}),/external symlink/)
    }finally{rmSync(root,{recursive:true,force:true})}
})
