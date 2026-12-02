/* SSH credentials stay in memory; host keys must match an explicit pin or OpenSSH known_hosts. */
import ssh2 from "./ssh_client.ts"
const { Client } = ssh2
import { readFileSync, existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { createHash, createHmac, timingSafeEqual } from "node:crypto"

export type SSH_Target = { username: string, host: string, port: number, password?: string, key?: string }
export function parse_target(value: string): SSH_Target {
    if (typeof value !== "string" || value.length > 262144) throw new Error("Invalid SSH target")
    if (value.startsWith("base64:") && !value.includes("@")) {
        const encoded = value.slice(7), decoded = Buffer.from(encoded, "base64").toString("utf8")
        if (!encoded || Buffer.from(decoded).toString("base64") !== encoded) throw new Error("Invalid encoded SSH target")
        value = decoded
    }
    const at = value.lastIndexOf("@")
    if (at < 1 || /[\x00-\x1f]/.test(value)) throw new Error("Invalid SSH target; use user[:password]@host[:port][=key]")
    const auth = value.slice(0, at), colon = auth.indexOf(":"), username = colon < 0 ? auth : auth.slice(0, colon)
    let address = value.slice(at + 1), key: string | undefined
    const equal = address.indexOf("=")
    if (equal >= 0) { key = address.slice(equal + 1); address = address.slice(0, equal); if (!key) throw new Error("SSH key path is empty") }
    const match = /^(\[[a-fA-F\d:]+\]|[a-zA-Z\d._-]+)(?::(\d+))?$/.exec(address)
    if (!match || !/^[a-zA-Z\d_.-]+$/.test(username)) throw new Error("Invalid SSH username or host")
    const port = Number(match[2] ?? 22)
    if (port < 1 || port > 65535) throw new Error("Invalid SSH port")
    return { username, host: match[1].replace(/^\[|\]$/g, ""), port, ...(colon >= 0 ? { password: auth.slice(colon + 1) } : {}), ...(key ? { key } : {}) }
}
export function fingerprint(key: Buffer): string { return `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}` }
const equal = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b)
export function trusted_key(target: SSH_Target, key: Buffer, known_hosts: string, pin?: string): boolean {
    if (pin) return equal(Buffer.from(fingerprint(key)), Buffer.from(pin))
    const name = target.port === 22 ? target.host : `[${target.host}]:${target.port}`
    let trusted = false
    for (const line of known_hosts.split(/\r?\n/)) {
        const fields = line.trim().split(/\s+/), revoked = fields[0] === "@revoked"
        if (revoked) fields.shift()
        if (fields.length < 3 || fields[0].startsWith("#") || fields[0].startsWith("@")) continue
        const matches = fields[0].split(",").some(host => {
            if (host.startsWith("|1|")) {
                const [, , salt, hash] = host.split("|")
                return Boolean(salt && hash) && equal(createHmac("sha1", Buffer.from(salt, "base64")).update(name).digest(), Buffer.from(hash, "base64"))
            }
            return host === name
        })
        if (matches && equal(Buffer.from(fields[2], "base64"), key)) { if (revoked) return false; trusted = true }
    }
    return trusted
}
export async function ssh_execute(target: SSH_Target, program: string, pin?: string): Promise<string> {
    return ssh_program(target, program, pin, "node")
}
export async function ssh_shell(target: SSH_Target, program: string, pin?: string, privileged = false): Promise<string> {
    if (privileged && /[\r\n\x00]/.test(target.password ?? "")) throw new Error("The sudo password cannot contain line breaks or NUL")
    return ssh_program(target, program, pin, privileged ? "root-shell" : "shell")
}
async function ssh_program(target: SSH_Target, program: string, pin: string | undefined, mode: "node" | "shell" | "root-shell"): Promise<string> {
    const known = join(homedir(), ".ssh", "known_hosts"), known_hosts = existsSync(known) ? readFileSync(known, "utf8") : ""
    const client = new Client()
    return new Promise((resolve, reject) => {
        let settled = false, output = "", host_rejected = false
        const finish = (error?: Error) => { if (settled) return; settled = true; clearTimeout(timer); client.end(); error ? reject(error) : resolve(output) }
        const timer = setTimeout(() => finish(new Error("Node operation timed out; inspect node status before retrying")), 90 * 60_000)
        client.on("error", () => finish(new Error(host_rejected ? "SSH host key is unknown or changed; verify it and add known_hosts or deployment.ssh_fingerprint" : "SSH connection or authentication failed")))
        client.on("close", () => { if (!settled) finish(new Error("SSH disconnected before the operation completed; inspect node status")) })
        client.on("ready", () => {
            // Fixed command: all configuration and program input travel over encrypted stdin, never shell arguments.
            const command = mode === "node" ? 'PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin" node --input-type=module' : mode === "shell" ? "sh -s" : `sh -c 'IFS= read -r JAZU_SUDO_PASSWORD; if [ "$(id -u)" = 0 ]; then unset JAZU_SUDO_PASSWORD; exec sh -s; fi; command -v sudo >/dev/null 2>&1 || exit 78; printf "%s\\n" "$JAZU_SUDO_PASSWORD" | sudo -S -p "" -v >/dev/null 2>&1 || exit 77; unset JAZU_SUDO_PASSWORD; sudo -n sh -s'`
            client.exec(command, (error, stream) => {
                if (error) return finish(new Error("Cannot start the operation on the selected host"))
                stream.on("data", (bytes: Buffer) => { output += bytes.toString(); if (output.length > 1024 * 1024) finish(new Error("Node response exceeded its limit")) })
                stream.stderr.on("data", () => { /* Remote failures return a bounded public protocol response, not raw tool output. */ })
                stream.on("error", () => finish(new Error("SSH execution failed")))
                stream.on("close", (code: number) => code === 0 ? finish() : finish(new Error(mode === "root-shell" && code === 78 ? "sudo is missing on the selected host" : mode === "root-shell" && code === 77 ? "sudo authentication failed; the target password or passwordless sudo is required" : "Node operation failed on the selected host")))
                stream.end((mode === "root-shell" ? (target.password ?? "") + "\n" : "") + program)
            })
        })
        try {
            client.connect({ host: target.host, port: target.port, username: target.username, password: target.password, passphrase: target.password, privateKey: target.key ? readFileSync(target.key.startsWith("~/") ? join(homedir(), target.key.slice(2)) : target.key) : undefined, agent: process.env.SSH_AUTH_SOCK, readyTimeout: 20_000, keepaliveInterval: 15_000, keepaliveCountMax: 4, hostVerifier(key: Buffer) { const accepted = trusted_key(target, key, known_hosts, pin); host_rejected = !accepted; return accepted } })
        } catch { finish(new Error("Cannot read the SSH identity or connect to the selected host")) }
    })
}
