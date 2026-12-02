/* Tor is a system service modifier; key material stays in its existing onion directory and is never bundled or logged. */
import { spawn } from "node:child_process"
import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from "node:fs"
import { join } from "node:path"

export function tor_configuration(root: string, address: string, target: URL, api?: URL): string {
    if (!/^[a-z2-7]{56}\.onion$/.test(address)) throw new Error("Tor requires a v3 onion address")
    if (/[\r\n\0]/.test(root)) throw new Error("Tor paths cannot contain line breaks")
    if (!["127.0.0.1", "localhost", "[::1]"].includes(target.hostname) || target.protocol !== "http:") throw new Error("Tor must forward to the local HTTP backend")
    if (api && (!["127.0.0.1", "localhost", "[::1]"].includes(api.hostname) || api.protocol !== "http:" || !api.port || api.port === "80")) throw new Error("Tor APIs need a separate local HTTP port")
    const directory = join(root, address)
    if (!existsSync(join(directory, "hs_ed25519_secret_key")) || !existsSync(join(directory, "hostname"))) throw new Error(`The ${address} key directory needs hostname and hs_ed25519_secret_key`)
    if (readFileSync(join(directory, "hostname"), "utf8").trim() !== address) throw new Error("The onion hostname does not match the requested key directory")
    if (process.platform !== "win32") chmodSync(directory, 0o700)
    const quote = (path: string) => `"${path.replace(/\\/g, "/").replace(/"/g, '\\"')}"`
    return [`DataDirectory ${quote(join(root, ".server/serve/tor/data"))}`, "SocksPort 0", "Log notice stdout", `HiddenServiceDir ${quote(directory)}`, `HiddenServicePort 80 ${target.hostname}:${target.port}`, ...(api ? [`HiddenServicePort ${api.port} ${api.hostname}:${api.port}`] : []), ""].join("\n")
}
export async function serve_tor(root: string, address: string, target: URL, launch: typeof spawn = spawn, api?: URL): Promise<{ close(): Promise<void> }> {
    const config = tor_configuration(root, address, target, api), directory = join(root, ".server/serve/tor")
    mkdirSync(directory, { recursive: true, mode: 0o700 }); const file = join(directory, "torrc"); writeFileSync(file, config, { mode: 0o600 })
    const child = launch(process.env.TOR_BIN ?? "tor", ["-f", file], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
    const close = async () => { if (child.pid && child.exitCode === null && child.signalCode === null) await new Promise<void>(resolve => { child.once("close", () => resolve()); child.kill("SIGTERM") }) }
    try {
        await new Promise<void>((resolve, reject) => {
            let text = ""
            const timer = setTimeout(() => reject(new Error("Tor did not bootstrap; check network access and the existing onion keys")), 120000)
            const finish = (error?: Error) => { clearTimeout(timer); error ? reject(error) : resolve() }
            child.once("error", error => finish(Object.assign(new Error("Cannot run the system tor binary; install Tor with your package manager or set TOR_BIN"), { cause: error })))
            child.once("exit", code => finish(new Error(`Tor exited before readiness (${code})`)))
            const output = (bytes: Buffer) => { text = (text + bytes.toString()).slice(-8192); if (/Bootstrapped 100%/.test(text)) finish() }
            child.stdout?.on("data", output); child.stderr?.on("data", output)
        })
        console.log(`Tor ready at http://${address}/`)
        return { close }
    } catch (error) { await close(); throw error }
}
