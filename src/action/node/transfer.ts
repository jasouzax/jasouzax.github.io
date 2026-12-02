/* Transfer regular provisioning artifacts through SFTP, without spawning SSH or copying private settings. */
import ssh2 from "./ssh_client.ts"
import { createReadStream, existsSync, lstatSync, readFileSync } from "node:fs"
import { pipeline } from "node:stream/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { trusted_key, type SSH_Target } from "./ssh.ts"
export type Upload = { file: string, name: "source.bundle" | "content.tar" | "native.tar" | "onion.tar" | "programs.tar" }
export async function upload_artifacts(target: SSH_Target, directory: string, files: Upload[], pin?: string): Promise<void> {
    if (!/^\/tmp\/jazu-provision\.[A-Za-z0-9]{8,32}$/.test(directory)) throw new Error("Invalid provisioning transfer directory")
    if (new Set(files.map(item => item.name)).size !== files.length) throw new Error("Duplicate provisioning artifact")
    for (const item of files) {
        if (!["source.bundle", "content.tar", "native.tar", "onion.tar", "programs.tar"].includes(item.name) || !lstatSync(item.file).isFile() || lstatSync(item.file).isSymbolicLink()) throw new Error("Only regular provisioning artifacts can be uploaded")
    }
    const known = join(homedir(), ".ssh/known_hosts"), known_hosts = existsSync(known) ? readFileSync(known, "utf8") : "", client = new ssh2.Client()
    await new Promise<void>((resolve, reject) => {
        let settled = false, untrusted = false
        const finish = (error?: Error) => { if (settled) return; settled = true; clearTimeout(timer); client.end(); error ? reject(error) : resolve() }
        const timer = setTimeout(() => finish(new Error("Provisioning upload timed out")), 90 * 60_000)
        client.on("error", () => finish(new Error(untrusted ? "SSH host key is unknown or changed" : "Provisioning SSH connection failed")))
        client.on("close", () => { if (!settled) finish(new Error("SSH disconnected during provisioning upload")) })
        client.on("ready", () => client.sftp(async (error, sftp) => {
            if (error) return finish(new Error("The selected host does not support SFTP"))
            try {
                for (const item of files) await pipeline(createReadStream(item.file), sftp.createWriteStream(`${directory}/${item.name}`, { flags: "wx", mode: 0o600 }))
                finish()
            } catch { finish(new Error("Provisioning artifact upload failed")) }
            finally { sftp.end() }
        }))
        try { client.connect({host:target.host,port:target.port,username:target.username,password:target.password,passphrase:target.password,privateKey:target.key ? readFileSync(target.key.startsWith("~/") ? join(homedir(),target.key.slice(2)) : target.key) : undefined,agent:process.env.SSH_AUTH_SOCK,readyTimeout:20_000,keepaliveInterval:15_000,keepaliveCountMax:4,hostVerifier(key:Buffer){const accepted=trusted_key(target,key,known_hosts,pin);untrusted=!accepted;return accepted}}) }
        catch { finish(new Error("Cannot read the SSH identity or upload provisioning artifacts")) }
    })
}
