import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync,mkdirSync,writeFileSync,rmSync,existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { execFileSync } from "node:child_process"
import { prepare_node_artifacts } from "../../../../src/action/node/artifacts.ts"
test("provisioning archives preserve Git history and content while excluding untracked source and nested private settings",async()=>{
    const root=mkdtempSync(join(tmpdir(),"jazu-artifacts-")),source=join(root,"source"),site=join(root,"site"),clone=join(root,"clone")
    mkdirSync(source);mkdirSync(join(site,"content"),{recursive:true})
    const git=(cwd:string,...args:string[])=>execFileSync("git",args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim()
    try {
        git(source,"init","-b","staging");git(source,"config","user.name","Test");git(source,"config","user.email","test@example.invalid")
        writeFileSync(join(source,"code.txt"),"committed source");git(source,"add",".");git(source,"commit","-m","feat: synthetic source")
        writeFileSync(join(source,".env"),"SYNTHETIC_SECRET=never transfer");writeFileSync(join(source,"untracked.txt"),"not committed")
        writeFileSync(join(site,"content","page.md"),"public page");writeFileSync(join(site,"content",".env"),"SYNTHETIC_SECRET=never transfer")
        const artifacts=await prepare_node_artifacts(source,site,"staging")
        try {
            git(root,"clone","--branch","staging",artifacts.files[0].file,clone)
            assert.equal(git(clone,"rev-parse","HEAD"),artifacts.commit);assert(!existsSync(join(clone,".env")));assert(!existsSync(join(clone,"untracked.txt")))
            const names=execFileSync("tar",["-tf",artifacts.files[1].file],{encoding:"utf8"})
            assert.match(names,/content\/page.md/);assert(!names.includes(".env"));assert.equal(Object.keys(artifacts.checksums).length,2)
        } finally {artifacts.dispose();assert(!existsSync(artifacts.directory))}
    } finally {rmSync(root,{recursive:true,force:true})}
})
