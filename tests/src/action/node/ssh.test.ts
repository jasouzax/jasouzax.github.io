import { test } from "node:test"
import assert from "node:assert/strict"
import ssh2 from "ssh2"
const { Server, utils } = ssh2
import { createHmac } from "node:crypto"
import { parse_target, fingerprint, trusted_key, ssh_execute, ssh_shell } from "../../../../src/action/node/ssh.ts"

test("SSH target parsing preserves password symbols and supports IPv6 and key paths", () => {
    assert.deepEqual(parse_target("person:p:a@ss@host.example:2200=C:/keys/id"), { username: "person", password: "p:a@ss", host: "host.example", port: 2200, key: "C:/keys/id" })
    assert.equal(parse_target("person@[::1]:2222").host, "::1")
    for (const value of ["host", "person@host;id", "person@host:0", "person@host:65536", "person@host="]) assert.throws(() => parse_target(value))
})

test("fresh-host SSH shell keeps sudo authentication off command arguments and reports privilege failures", async () => {
    const keys = utils.generateKeyPairSync("ed25519"), parsed = utils.parseKey(keys.private)
    if (parsed instanceof Error || Array.isArray(parsed)) throw Error("fixture key failed")
    const password = "synthetic:@'\"$()`", program = "printf 'public report'\n"
    let exit = 0, privileged = false
    const server = new Server({hostKeys:[keys.private]}, client => {
        client.on("error",()=>{})
        client.on("authentication", context=>context.method === "password" && context.password === password ? context.accept() : context.reject())
        client.on("ready",()=>client.on("session",accept=>accept().on("exec",(accept,_reject,info)=>{
            assert(!info.command.includes(password)); assert(!info.command.includes(program))
            assert(privileged ? info.command.includes("sudo -S") : info.command === "sh -s")
            const stream=accept(); let received=""
            stream.on("data",(bytes:Buffer)=>{received+=bytes.toString()})
            stream.on("end",()=>{assert.equal(received,(privileged ? password+"\n" : "")+program); stream.write("public report");stream.exit(exit);stream.end()})
        })))
    })
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve))
    const target={username:"test",password,host:"127.0.0.1",port:(server.address() as {port:number}).port}, pin=fingerprint(parsed.getPublicSSH())
    try {
        assert.equal(await ssh_shell(target,program,pin),"public report")
        privileged=true; assert.equal(await ssh_shell(target,program,pin,true),"public report")
        exit=78; await assert.rejects(ssh_shell(target,program,pin,true),/sudo is missing/)
        exit=77; await assert.rejects(ssh_shell(target,program,pin,true),/sudo authentication failed/)
        await assert.rejects(ssh_shell({...target,password:"bad\npassword"},program,pin,true),/line breaks/)
    } finally {await new Promise<void>(resolve=>server.close(()=>resolve()))}
})
test("known hosts accepts matching plain/hashed keys and rejects unknown, changed or revoked keys", () => {
    const key = Buffer.from("test-host-key"), target = parse_target("user@host:2222"), record = `[host]:2222 ssh-ed25519 ${key.toString("base64")}`
    assert(trusted_key(target, key, record)); assert(!trusted_key(target, Buffer.from("changed"), record))
    assert(!trusted_key(target, key, record + `\n@revoked ${record}`))
    const salt = Buffer.from("salt"), digest = createHmac("sha1", salt).update("[host]:2222").digest("base64")
    assert(trusted_key(target, key, `|1|${salt.toString("base64")}|${digest} ssh-ed25519 ${key.toString("base64")}`))
    assert(trusted_key(target, key, "", fingerprint(key))); assert(!trusted_key(target, key, ""))
})
test("a real SSH session verifies its host, authenticates and carries program input without shell interpolation", async () => {
    const keys = utils.generateKeyPairSync("ed25519"), parsed = utils.parseKey(keys.private)
    if (parsed instanceof Error || Array.isArray(parsed)) throw Error("fixture key failed")
    const server = new Server({ hostKeys: [keys.private] }, client => {
        client.on("error", () => {})
        client.on("authentication", context => context.method === "password" && context.password === "pass@word" ? context.accept() : context.reject())
        client.on("ready", () => client.on("session", accept => accept().on("exec", (accept, _reject, info) => {
            assert.equal(info.command, 'PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin" node --input-type=module')
            const stream = accept(); let input = ""
            stream.on("data", (bytes: Buffer) => { input += bytes.toString() }); stream.on("end", () => { assert.equal(input, "literal $() ` code"); stream.write('{"ok":true}'); stream.exit(0); stream.end() })
        })))
    })
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
    try {
        const port = (server.address() as { port: number }).port, target = parse_target(`user:pass@word@127.0.0.1:${port}`)
        assert.equal(await ssh_execute(target, "literal $() ` code", fingerprint(parsed.getPublicSSH())), '{"ok":true}')
        await assert.rejects(ssh_execute(target, "unused", fingerprint(Buffer.from("wrong"))), /host key/)
    } finally { await new Promise<void>(resolve => server.close(() => resolve())) }
})
