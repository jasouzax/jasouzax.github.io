import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync,mkdirSync,writeFileSync,rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { execFileSync } from "node:child_process"
import { source_metadata,validate_source_metadata,provisioning_source } from "../../../../src/action/node/source_metadata.ts"
test("build source metadata identifies the checkout and rejects credential-bearing origins",()=>{
    const root=mkdtempSync(join(tmpdir(),"jazu-source-metadata-")),git=(...args:string[])=>execFileSync("git",args,{cwd:root,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim()
    try {
        git("init","-b","staging");git("config","user.name","Test");git("config","user.email","test@example.invalid");writeFileSync(join(root,"code.txt"),"synthetic");git("add",".");git("commit","-m","feat: synthetic source");git("remote","add","origin","https://synthetic.invalid/source.git")
        const metadata=source_metadata(root);assert.deepEqual(metadata,{origin:"https://synthetic.invalid/source.git",branch:"staging",commit:git("rev-parse","HEAD")})
        const selected=provisioning_source(root,root);assert.equal(selected.directory,root);selected.dispose()
        const nested=join(root,"nested");mkdirSync(nested);assert.equal(source_metadata(nested),undefined)
        writeFileSync(join(nested,"package.json"),JSON.stringify({jazu_build:{source:metadata}}));assert.deepEqual(source_metadata(nested),metadata)
        git("remote","set-url","origin","https://synthetic-secret@synthetic.invalid/source.git");assert.equal(source_metadata(root),undefined)
        for(const origin of ["https://user:password@synthetic.invalid/source.git","file:///private","https://synthetic.invalid/source.git?token=synthetic"])assert.throws(()=>validate_source_metadata({...metadata,origin}),/credential-free/)
    } finally {rmSync(root,{recursive:true,force:true})}
})
