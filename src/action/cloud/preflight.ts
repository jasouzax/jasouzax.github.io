/* Read-only cloud preflight and append-only generated configuration; never log secret values. */
import { existsSync, readFileSync, appendFileSync, openSync, closeSync, unlinkSync } from "node:fs"
import { parseEnv } from "node:util"
import { createECDH, createHash, generateKeyPairSync, randomBytes } from "node:crypto"
import { join } from "node:path"
import type { site_config } from "../../../shared/config.ts"
import { node_listener_port } from "../../../shared/nodes.ts"
import { inspect_object_migrations, type Object_Migration } from "./object_migrations.ts"
import { permission_problems } from "./permissions.ts"

class provider_error extends Error {
    constructor(message: string, readonly status: number) { super(message) }
}

export function persist_generated(root: string, values: Record<string, string>, env: NodeJS.ProcessEnv = process.env): string[] {
    const file = env.JAZU_ENV_FILE ?? join(root, ".env"), lock = `${file}.generated.lock`, descriptor = openSync(lock, "wx", 0o600)
    try { return append_generated(file, values, env) }
    finally { closeSync(descriptor); unlinkSync(lock) }
}
function append_generated(file: string, values: Record<string, string>, env: NodeJS.ProcessEnv): string[] {
    const source = existsSync(file) ? readFileSync(file, "utf8") : ""
    const current = parseEnv(source), added: string[] = [], lines: string[] = [], updates: Record<string, string> = {}
    for (const [name, value] of Object.entries(values)) {
        if (!/^[A-Z][A-Z0-9_]*$/.test(name) || /[\r\n\0]/.test(value)) throw new Error("Invalid generated environment entry")
        if (current[name]) { updates[name] = env[name] || current[name]; continue }
        const selected = env[name] || value
        if (!selected) continue
        lines.push(`${name}=${JSON.stringify(selected)}`); added.push(name); updates[name] = selected
    }
    if (lines.length) {
        appendFileSync(file, "\n# BEGIN JAZU GENERATED (existing values are never replaced)\n" + lines.join("\n") + "\n# END JAZU GENERATED\n", { mode: 0o600 })
    }
    Object.assign(env, updates)
    return added
}

export async function cloud_preflight(root: string, config: site_config, env: NodeJS.ProcessEnv = process.env, request: typeof fetch = fetch, options: { persist?: boolean } = {}): Promise<{ account: string, zone: string, token_id: string, access_service_token_id?: string, object_migrations: Object_Migration | null }> {
    const required = ["CLOUDFLARE_API_TOKEN", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]
    const problems = required.filter(name => !env[name]?.trim()).map(name => `missing ${name}`)
    for(const node of (config.servers??[]).filter(node=>node.roles.some(role=>["repo","api","pipeline"].includes(role)))){try{node_listener_port(node)}catch(error){problems.push(`node ${node.id}: ${error instanceof Error?error.message:"invalid HTTP listener"}`)}}
    const origin_secret = env.ORIGIN_HMAC_SECRET || env.TF_VAR_origin_hmac_secret
    if (origin_secret && origin_secret.length < 32) problems.push("ORIGIN_HMAC_SECRET must be at least 32 characters")
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    if (!email.test(config.owner.email)) problems.push("config owner.email is required and must be an email address")
    if (env.GOOGLE_ADMIN_SUB && (env.GOOGLE_ADMIN_SUB.length > 255 || /[\s@\0]/.test(env.GOOGLE_ADMIN_SUB))) problems.push("GOOGLE_ADMIN_SUB must be an immutable Google subject, never an email address")
    if (env.OWNER_CLAIM_HASH && !/^[a-f\d]{64}$/.test(env.OWNER_CLAIM_HASH)) problems.push("OWNER_CLAIM_HASH must be a SHA-256 digest")
    const account_input = env.CLOUDFLARE_ACCOUNT_ID || env.TF_VAR_account_id
    const zone_input = env.CLOUDFLARE_ZONE_ID || env.TF_VAR_zone_id
    for (const [name, value] of [["CLOUDFLARE_ACCOUNT_ID", account_input], ["CLOUDFLARE_ZONE_ID", zone_input]]) if (value && !/^[a-f0-9]{32}$/i.test(value)) problems.push(`${name} must contain 32 hexadecimal characters`)
    const jwt = env.AUTH_JWT_SECRET || env.TF_VAR_auth_jwt_secret
    const vapid_public = env.VAPID_PUBLIC_KEY || env.TF_VAR_vapid_public_key
    const vapid_private = env.VAPID_PRIVATE_KEY || env.TF_VAR_vapid_private_key
    if (jwt && jwt.length < 32) problems.push("AUTH_JWT_SECRET must be at least 32 characters")
    const agent = env.SERVER_AGENT_SECRET || env.TF_VAR_server_agent_secret, fallback = env.WORK_FALLBACK_KEY || env.TF_VAR_work_fallback_key
    if (agent && agent.length < 32) problems.push("SERVER_AGENT_SECRET must be at least 32 characters")
    if (fallback && (!/^[A-Za-z0-9_-]{43}$/.test(fallback) || Buffer.from(fallback, "base64url").length !== 32)) problems.push("WORK_FALLBACK_KEY must encode exactly 32 bytes as base64url")
    if (Boolean(vapid_public) !== Boolean(vapid_private)) problems.push("restore the incomplete VAPID key pair; it will not be regenerated")
    else if (vapid_public && vapid_private) {
        try {
            const public_key = Buffer.from(vapid_public, "base64url"), private_key = Buffer.from(vapid_private, "base64url")
            if (public_key.length !== 65 || private_key.length !== 32 || public_key.toString("base64url") !== vapid_public || private_key.toString("base64url") !== vapid_private) throw new Error("Invalid encoding")
            const pair = createECDH("prime256v1"); pair.setPrivateKey(private_key)
            if (!pair.getPublicKey().equals(public_key)) throw new Error("Mismatched pair")
        } catch { problems.push("VAPID keys must be a matching P-256 base64url key pair; restore the originals instead of regenerating") }
    }
    const access_id = env.ACCESS_CLIENT_ID || env.TF_VAR_access_client_id, access_secret = env.ACCESS_CLIENT_SECRET || env.TF_VAR_access_client_secret
    if (Boolean(access_id) !== Boolean(access_secret)) problems.push("restore the incomplete Access service-token pair; it will not be regenerated")
    const r2_id = env.R2_ACCESS_KEY_ID || env.TF_VAR_r2_access_key_id, r2_secret = env.R2_SECRET_ACCESS_KEY || env.TF_VAR_r2_secret_access_key
    if (Boolean(r2_id) !== Boolean(r2_secret)) problems.push("restore the incomplete R2 credential pair; it will not be regenerated")
    const vapid_subject = env.VAPID_SUBJECT || env.TF_VAR_vapid_subject
    if (vapid_subject) {
        try {
            const subject = new URL(vapid_subject)
            if (subject.username || subject.password || !(subject.protocol === "https:" || subject.protocol === "mailto:" && email.test(subject.pathname))) throw new Error("Invalid subject")
        } catch { problems.push("VAPID_SUBJECT must be an HTTPS URL or mailto email address") }
    }
    if (problems.length) throw new Error(`Cloud preflight:\n${problems.map(problem => `- ${problem}`).join("\n")}`)
    const api = async <T>(path: string, label: string): Promise<T> => {
        const response = await request(`https://api.cloudflare.com/client/v4${path}`, { headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` }, redirect: "error", signal: AbortSignal.timeout(15000) })
        if (!response.ok) throw new provider_error(`Cloud preflight: ${label} denied (${response.status}); check token permissions and resource scope`, response.status)
        const body = await response.json() as { success: boolean, result: T }
        if (!body.success) throw new Error(`Cloud preflight: ${label} failed`)
        return body.result
    }
    const accounts = await api<{ id: string }[]>("/accounts?per_page=50", "account discovery")
    const account = account_input || (accounts.length === 1 ? accounts[0].id : "")
    if (!account || !accounts.some(item => item.id === account)) throw new Error("Cloud preflight: set CLOUDFLARE_ACCOUNT_ID to an account accessible to this token")
    if (!/^[a-f0-9]{32}$/i.test(account)) throw new Error("Cloud preflight: invalid account ID")
    // Account-owned and user-owned tokens have different verification endpoints.
    let token: { id: string, status: string }, token_base = `/accounts/${account}/tokens`
    try { token = await api(`${token_base}/verify`, "account token verification") }
    catch (error) {
        if (!(error instanceof provider_error) || ![401, 403].includes(error.status)) throw error
        token_base = "/user/tokens"
        token = await api(`${token_base}/verify`, "user token verification")
    }
    if (token.status !== "active") throw new Error("Cloud preflight: Cloudflare token is not active")
    if (!/^[a-f0-9]{32}$/i.test(token.id)) throw new Error("Cloud preflight: token verification returned no valid token identifier")
    const host = new URL(config.base_url).hostname
    const labels = host.split(".")
    let zones: { id: string, name: string, account?: { id: string } }[] = []
    for (let index = 0; index < labels.length - 1 && !zones.length; index++) zones = await api(`/zones?name=${encodeURIComponent(labels.slice(index).join("."))}&account.id=${account}`, "zone discovery")
    if (zones.length !== 1 || !/^[a-f0-9]{32}$/i.test(zones[0].id)) throw new Error("Cloud preflight: no unique Cloudflare zone matches config.base_url")
    if (zone_input && zone_input !== zones[0].id) throw new Error("Cloud preflight: configured zone does not match config.base_url")
    const probes = [[`/accounts/${account}/pages/projects`, "Pages"], [`/accounts/${account}/workers/scripts`, "Workers"], [`/accounts/${account}/r2/buckets`, "R2"], [`/accounts/${account}/storage/kv/namespaces`, "KV"], [`/accounts/${account}/d1/database`, "D1"], [`/zones/${zones[0].id}/dns_records?per_page=1`, "DNS"], [`/accounts/${account}/access/apps`, "Access"], [`/accounts/${account}/cfd_tunnel?is_deleted=false`, "Tunnel"]]
    const results = await Promise.allSettled(probes.map(([path, label]) => api(path, label)))
    const failures = results.filter((item): item is PromiseRejectedResult => item.status === "rejected")
    const permission_errors: string[] = failures.map(item => item.reason.message)
    let access_service_token_id = env.ACCESS_SERVICE_TOKEN_ID || env.TF_VAR_access_service_token_id
    try {
        const details = await api<{ policies: unknown }>(`${token_base}/${token.id}`, "token policy inspection (requires API Tokens Read or Account API Tokens Read)")
        permission_errors.push(...permission_problems(details.policies, account, zones[0].id).map(problem => `Cloud preflight: ${problem}`))
    } catch (error) { permission_errors.push(error instanceof Error ? error.message : "Cloud preflight: token policy inspection failed") }
    if (access_id && !access_service_token_id && config.servers?.some(node => node.roles.some(role => ["repo", "api", "pipeline"].includes(role)))) {
        try {
            const tokens = await api<{ id: string, client_id: string }[]>(`/accounts/${account}/access/service_tokens`, "existing Access service token")
            const matches = tokens.filter(token => token.client_id === access_id)
            if (matches.length !== 1 || typeof matches[0].id !== "string" || !/^[a-f0-9-]{32,36}$/i.test(matches[0].id)) permission_errors.push("Cloud preflight: supplied Access credentials do not identify one service token in the selected account")
            else access_service_token_id = matches[0].id
        } catch (error) { permission_errors.push(error instanceof Error ? error.message : "Cloud preflight: Access service token lookup failed") }
    }
    let object_migrations: Object_Migration | null = null
    if (config.deploy?.worker_name) try { object_migrations = await inspect_object_migrations(account, config.deploy.worker_name, env.CLOUDFLARE_API_TOKEN!, request) }
    catch (error) { permission_errors.push(error instanceof Error ? error.message : "Cloud preflight: Durable Object metadata inspection failed") }
    if (permission_errors.length) throw new Error(permission_errors.join("\n"))
    const absent = [!jwt && "AUTH_JWT_SECRET", !vapid_private && "VAPID_PRIVATE_KEY", !env.ORIGIN_HMAC_SECRET && !env.TF_VAR_origin_hmac_secret && "ORIGIN_HMAC_SECRET", !env.SERVER_AGENT_SECRET && !env.TF_VAR_server_agent_secret && "SERVER_AGENT_SECRET", !env.WORK_FALLBACK_KEY && !env.TF_VAR_work_fallback_key && "WORK_FALLBACK_KEY"].filter((name): name is string => Boolean(name))
    let deployed: string[] = []
    if (absent.length && config.deploy?.worker_name) {
        try {
            const settings = await api<{ bindings?: { name: string, type: string }[] }>(`/accounts/${account}/workers/scripts/${encodeURIComponent(config.deploy.worker_name)}/settings`, "existing Worker signing keys")
            deployed = absent.filter(name => settings.bindings?.some(binding => binding.name === name && binding.type === "secret_text"))
        } catch (error) {
            if (!(error instanceof provider_error) || error.status !== 404) throw error
        }
    }
    if (deployed.length) {
        const message = `Cloud preflight: existing Worker has ${deployed.join(", ")} without local copies; restore the original keys or use a deployment path with inherited secret bindings. No replacement keys were generated.`
        if (options.persist !== false) throw new Error(message)
        console.log(message)
    }
    if (options.persist === false) {
        console.log("Cloud preflight passed token, account, zone, service reads and scoped write-policy checks. Configuration and infrastructure unchanged; Google consent is not exercised.")
        return { account, zone: zones[0].id, token_id: token.id, object_migrations, ...(access_service_token_id ? { access_service_token_id } : {}) }
    }
    const generated: Record<string, string> = { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_ZONE_ID: zones[0].id, VAPID_SUBJECT: `mailto:${config.owner.email}`, AUTH_JWT_SECRET: jwt || randomBytes(32).toString("base64url") }
    for (const [name, alias] of [["ORIGIN_HMAC_SECRET", "origin_hmac_secret"], ["SERVER_AGENT_SECRET", "server_agent_secret"], ["WORK_FALLBACK_KEY", "work_fallback_key"]]) generated[name] = env[name] || env[`TF_VAR_${alias}`] || randomBytes(32).toString("base64url")
    generated.R2_ACCESS_KEY_ID = r2_id || token.id
    generated.R2_SECRET_ACCESS_KEY = r2_secret || createHash("sha256").update(env.CLOUDFLARE_API_TOKEN!).digest("hex")
    if (access_service_token_id) generated.ACCESS_SERVICE_TOKEN_ID = access_service_token_id
    if (vapid_public) {
        generated.VAPID_PUBLIC_KEY = vapid_public
        generated.VAPID_PRIVATE_KEY = vapid_private!
    } else {
        const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" }), public_key = pair.publicKey.export({ format: "jwk" }), private_key = pair.privateKey.export({ format: "jwk" })
        generated.VAPID_PUBLIC_KEY = Buffer.concat([Buffer.from([4]), Buffer.from(public_key.x!, "base64url"), Buffer.from(public_key.y!, "base64url")]).toString("base64url")
        generated.VAPID_PRIVATE_KEY = private_key.d!
    }
    persist_generated(root, generated, env)
    env.TF_VAR_account_id ||= account; env.TF_VAR_zone_id ||= zones[0].id
    console.log("Cloud preflight passed account, zone, service reads and scoped write-policy checks.")
    return { account, zone: zones[0].id, token_id: token.id, object_migrations, ...(access_service_token_id ? { access_service_token_id } : {}) }
}
