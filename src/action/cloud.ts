/* Existing CLI deploy behavior, owned by its step. */
import { output_directory } from "../../shared/paths.ts"
import { deploy } from "./cloud/deploy.ts"
import { show, run_build } from "./make.ts"
import type { flags } from "../cli/config.ts"
import { cloud_preflight } from "./cloud/preflight.ts"
import { load_env } from "./cloud/deploy.ts"
import { load_config } from "../../shared/config.ts"
import { owner_bootstrap, persist_owner_reset } from "./cloud/owner.ts"
import { persist_generated } from "./cloud/preflight.ts"
import { infra_revision, deployed_stamps, deployment_decision, content_modified } from "./cloud/revision.ts"
import { fileURLToPath } from "node:url"
import { createHash } from "node:crypto"
import { inspect_state, type Remote_State } from "./cloud/state.ts"
import { inspect_tunnel_nodes,provision_tunnel_nodes,type Tunnel_Node } from "./cloud/nodes.ts"
import { with_cloud_lock } from "./cloud/lock.ts"
import { refresh_cloud_environment } from "./cloud/environment.ts"

export async function cloud_command(root: string, flags: flags): Promise<void> {
    if(flags.preflight&&flags.dry_run)throw Error("Choose --preflight for online read-only checks or --dry_run for offline deployment preparation")
    return with_cloud_lock(root,()=>run_cloud(root,flags))
}
async function run_cloud(root:string,flags:flags):Promise<void>{
    refresh_cloud_environment(process.env.JAZU_ENV_FILE)
    if (flags.reset_owner && !process.env.JAZU_ENV_FILE) throw new Error("Owner reset requires an existing private environment file on this machine")
    if (flags.reset_owner) process.env.TF_VAR_google_admin_sub = process.env.GOOGLE_ADMIN_SUB
    if (flags.preflight && flags.dry_run) throw new Error("Choose --preflight for online read-only checks or --dry_run for offline deployment preparation")
    const config = await load_config(root, { file: flags.config_file ? String(flags.config_file) : undefined, overrides: flags.config_overrides ? JSON.parse(String(flags.config_overrides)) : undefined })
    let stamps: Awaited<ReturnType<typeof deployed_stamps>> | undefined
    let state: Remote_State | undefined
    let tunnel_nodes:Tunnel_Node[]=[]
    const revision = flags.dry_run ? undefined : infra_revision(fileURLToPath(new URL("../../", import.meta.url)))
    if (!flags.dry_run) {
        load_env(root)
        const discovered = await cloud_preflight(root, config, process.env, fetch, { persist: false })
        tunnel_nodes=await inspect_tunnel_nodes(root,config)
        if (flags.preflight) return
        process.env.TF_VAR_account_id ||= discovered.account; process.env.TF_VAR_zone_id ||= discovered.zone
        if (discovered.access_service_token_id) process.env.TF_VAR_access_service_token_id ||= discovered.access_service_token_id
        process.env.TF_VAR_r2_access_key_id ||= process.env.R2_ACCESS_KEY_ID || discovered.token_id
        process.env.TF_VAR_r2_secret_access_key ||= process.env.R2_SECRET_ACCESS_KEY || createHash("sha256").update(process.env.CLOUDFLARE_API_TOKEN!).digest("hex")
        stamps = await deployed_stamps(config, process.env)
        if(process.env.JAZU_NODE_ENROLL==="1"&&revision!<stamps.revision)throw Error("The installed CLI's cloud source is older than the deployed infrastructure; update the CLI before enrolling this node")
        if ((flags.plan || flags.force || revision! > stamps.revision) && process.env.TF_VAR_object_migrations === undefined) process.env.TF_VAR_object_migrations = JSON.stringify(discovered.object_migrations)
        if (flags.plan || flags.force || revision! > stamps.revision) state = await inspect_state(root, config, process.env, { plan: Boolean(flags.plan), deployed: stamps.revision > 0 || stamps.published > 0 })
        if (!flags.plan && (flags.force || revision! > stamps.revision)) await cloud_preflight(root, config, process.env)
    }
    const apply = !flags.dry_run && !flags.plan && (flags.force || revision! > stamps!.revision)
    const owner = apply ? owner_bootstrap(process.env,stamps!.revision>0) : {}
    const result = await run_build(root, { ...flags, force: false }, false)
    show(result)
    const out = output_directory(root, String(flags.out ?? "dist"))
    const decision = stamps && deployment_decision(revision!, stamps.revision, content_modified(out), stamps.published, Boolean(flags.force))
    await deploy(root, out, result, String(flags.target ?? "all"), Boolean(flags.dry_run), { plan: Boolean(flags.plan), decision, state })
    if(!flags.dry_run&&!flags.plan)await provision_tunnel_nodes(tunnel_nodes)
    if (flags.reset_owner) persist_owner_reset(process.env.JAZU_ENV_FILE, process.env.GOOGLE_ADMIN_SUB)
    if (owner.hash) {
        persist_generated(root, { OWNER_CLAIM_HASH: owner.hash })
        console.log(`One-time owner code: ${owner.code}\nSign in with Google, open Passkeys, claim ownership with this code, then register at least two passkeys. This code is not stored and cannot reset an established owner.`)
    }
    return
}
