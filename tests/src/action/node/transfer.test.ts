import { test } from "node:test"
import assert from "node:assert/strict"
import ssh2 from "ssh2"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fingerprint } from "../../../../src/action/node/ssh.ts"
import { upload_artifacts } from "../../../../src/action/node/transfer.ts"
test("SFTP streams a regular artifact exclusively into the private provisioning directory", async () => {
    const keys=ssh2.utils.generateKeyPairSync("ed25519"), key=ssh2.utils.parseKey(keys.private)
    if(key instanceof Error || Array.isArray(key))throw Error("fixture key failed")
    const root=mkdtempSync(join(tmpdir(),"jazu-upload-")), file=join(root,"synthetic.bundle"), bytes=Buffer.alloc(200_000,17)
    writeFileSync(file,bytes);let received=Buffer.alloc(bytes.length), count=0
    const server=new ssh2.Server({hostKeys:[keys.private]},client=>{
        client.on("error",()=>{});client.on("authentication",context=>context.method==="password"&&context.password==="synthetic"?context.accept():context.reject())
        client.on("ready",()=>client.on("session",accept=>accept().on("sftp",accept=>{
            const sftp=accept()
            sftp.on("OPEN",(id,path,flags,attrs)=>{
                assert.equal(path,"/tmp/jazu-provision.ABCDEFGH/source.bundle");assert.equal(attrs.mode,0o600)
                // SSH_FXF_EXCL and SSH_FXF_CREAT prevent replacing pre-existing files.
                assert(flags & 0x20);assert(flags & 0x08);sftp.handle(id,Buffer.from("fixture"))
            })
            sftp.on("WRITE",(id,_handle,offset,data)=>{data.copy(received,offset);count+=data.length;sftp.status(id,0)})
            sftp.on("CLOSE",(id)=>sftp.status(id,0))
        })))
    })
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve))
    const target={username:"test",password:"synthetic",host:"127.0.0.1",port:(server.address() as {port:number}).port}
    try {
        await assert.rejects(upload_artifacts(target,"/tmp/../etc",[{file,name:"source.bundle"}]),/Invalid provisioning/)
        await upload_artifacts(target,"/tmp/jazu-provision.ABCDEFGH",[{file,name:"source.bundle"}],fingerprint(key.getPublicSSH()))
        assert.equal(count,bytes.length);assert.deepEqual(received,bytes)
        await assert.rejects(upload_artifacts(target,"/tmp/jazu-provision.ABCDEFGH",[{file,name:"source.bundle"}],fingerprint(Buffer.from("wrong"))),/host key/)
    } finally {await new Promise<void>(resolve=>server.close(()=>resolve()));rmSync(root,{recursive:true,force:true})}
})
