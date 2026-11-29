/* Existing CLI deploy behavior, owned by its step. */
import { output_directory } from "../../shared/paths.ts"
import { deploy } from "./cloud_deploy.ts"
import { show, run_build } from "../action/make.ts"
import type { flags } from "../cli/config.ts"
import { cloud_preflight } from "./cloud_preflight.ts"
import { load_env } from "./cloud_deploy.ts"
import { load_config } from "../../shared/config.ts"
import { owner_bootstrap, persist_owner_reset } from "../action/cloud/owner.ts"
import { persist_generated } from "./cloud_preflight.ts"

export async function cloud_command(root: string, flags: flags): Promise<void> {
    if (flags.reset_owner && !process.env.JAZU_ENV_FILE) throw new Error("Owner reset requires an existing private environment file on this machine")
    if (flags.reset_owner) process.env.TF_VAR_google_admin_sub = process.env.GOOGLE_ADMIN_SUB
    if (flags.preflight && flags.dry_run) throw new Error("Choose --preflight for online read-only checks or --dry_run for offline deployment preparation")
    if (!flags.dry_run) {
        load_env(root)
        await cloud_preflight(root, await load_config(root, { file: flags.config_file ? String(flags.config_file) : undefined, overrides: flags.config_overrides ? JSON.parse(String(flags.config_overrides)) : undefined }), process.env, fetch, { persist: !flags.preflight })
        if (flags.preflight) return
    }
    const owner = flags.dry_run ? {} : owner_bootstrap(process.env)
    const result = await run_build(root, flags, false)
    show(result)
    await deploy(root, output_directory(root, String(flags.out ?? "dist")), result, String(flags.target ?? "all"), Boolean(flags.dry_run))
    if (flags.reset_owner) persist_owner_reset(process.env.JAZU_ENV_FILE, process.env.GOOGLE_ADMIN_SUB)
    if (owner.hash) {
        persist_generated(root, { OWNER_CLAIM_HASH: owner.hash })
        console.log(`One-time owner code: ${owner.code}\nSign in with Google, open Passkeys, claim ownership with this code, then register at least two passkeys. This code is not stored and cannot reset an established owner.`)
    }
    return
}
