/* The local certificate belongs to persistent serve state; only its public fingerprint leaves this module. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { hostname, networkInterfaces } from "node:os"
import { X509Certificate, createPrivateKey } from "node:crypto"
import { generate } from "selfsigned"

export type Tls_Config = { cert: string, key: string, fingerprint: string }
export function local_hosts(host: string, onion?: string): string[] {
    const addresses = Object.values(networkInterfaces()).flatMap(entries => entries ?? []).map(entry => entry.address).filter(address => !address.includes("%"))
    return [...new Set(["localhost", "127.0.0.1", "[::1]", hostname().toLowerCase(), `${hostname().toLowerCase()}.local`, ...addresses.map(address => address.includes(":") ? `[${address}]` : address), ...(!["0.0.0.0", "::"].includes(host) ? [host.includes(":") ? `[${host}]` : host] : []), ...(onion ? [onion] : [])])]
}
export async function serve_tls(root: string, host: string, cert_file?: string, key_file?: string, onion?: string): Promise<Tls_Config> {
    if (Boolean(cert_file) !== Boolean(key_file)) throw new Error("Supply both --serve-cert and --serve-key")
    const directory = join(root, ".server/serve/tls")
    const cert_path = cert_file ? resolve(root, cert_file) : join(directory, "host.crt"), key_path = key_file ? resolve(root, key_file) : join(directory, "host.key")
    if (!cert_file && !existsSync(cert_path) && !existsSync(key_path)) {
        mkdirSync(directory, { recursive: true, mode: 0o700 })
        const hosts = local_hosts(host, onion)
        const altNames = hosts.map(value => value.startsWith("[") || /^\d+\.\d+\.\d+\.\d+$/.test(value) ? { type: 7 as const, ip: value.replace(/^\[|\]$/g, "") } : { type: 2 as const, value })
        const generated = await generate([{ name: "commonName", value: "localhost" }], { keySize: 2048, algorithm: "sha256", extensions: [{ name: "basicConstraints", cA: false }, { name: "keyUsage", digitalSignature: true, keyEncipherment: true }, { name: "extKeyUsage", serverAuth: true }, { name: "subjectAltName", altNames }] })
        writeFileSync(key_path, generated.private, { mode: 0o600, flag: "wx" }); writeFileSync(cert_path, generated.cert, { mode: 0o644, flag: "wx" })
    }
    if (!existsSync(cert_path) || !existsSync(key_path)) throw new Error("The TLS certificate and key must both exist; supply a complete pair")
    const cert = readFileSync(cert_path, "utf8"), key = readFileSync(key_path, "utf8"), parsed = new X509Certificate(cert)
    if (!parsed.checkPrivateKey(createPrivateKey(key))) throw new Error("TLS certificate and private key do not match")
    if (Date.parse(parsed.validTo) <= Date.now()) throw new Error("TLS certificate expired; supply a replacement certificate and key")
    return { cert, key, fingerprint: parsed.fingerprint256 }
}
