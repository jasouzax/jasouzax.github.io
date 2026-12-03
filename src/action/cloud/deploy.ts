import { existsSync, mkdirSync, writeFileSync, copyFileSync, readdirSync, readFileSync, unlinkSync } from "node:fs"
import { join, resolve } from "node:path"
import { spawnSync } from "node:child_process"
import { build as esbuild_build } from "esbuild"
import type { build_result } from "../../../engine/build/build.ts"
import { stage_pages, wrangler_pages_deploy } from "./publish.ts"
import type { Asset_Upload } from "./publish.ts"
import { clone_origins, project_declarations } from "../../../shared/content/pipeline.ts"
import { role_origin,node_listener_port } from "../../../shared/nodes.ts"
import { fileURLToPath } from "node:url"
import type { Deployment_Decision } from "./revision.ts"
import { persist_cloud_outputs } from "./outputs.ts"
import { roles } from "../../server/role.ts"
import { activate_state, finish_state_migration, type Remote_State } from "./state.ts"
import { publish_repository_sources } from "./repositories.ts"

export type asset_upload = Asset_Upload

// Staging (including the optional overlay such as the static git mirror) lives in publish.ts and is shared with CD.
export async function prepare_deploy(root: string, out: string, result: build_result, limit = 25 * 1024 * 1024, overlay_dir?: string, revision?: number): Promise<{ pages_dir: string, worker_bundle: string, var_file: string, uploads: asset_upload[] }> {
    const { stage, pages, uploads } = stage_pages(root, out, limit, overlay_dir)
    // Terraform uploads a single ES module, so bundle the Worker (and its local imports) here.
    const worker_bundle = join(stage, "worker.js")
    const worker_entry = fileURLToPath(new URL("../../../cloud/router/index.ts", import.meta.url))
    await esbuild_build({ entryPoints: [worker_entry], outfile: worker_bundle, bundle: true, format: "esm", platform: "browser", target: "es2022", minify: false, logLevel: "silent" })
    const projects = [...new Set(result.model.objects.filter(node => node.tag === "project").map(node => node.attrs.id))]
    const var_file = join(stage, "deploy.auto.tfvars.json")
    writeFileSync(var_file, JSON.stringify({
        worker_name: result.model.config.deploy.worker_name,
        pages_project: result.model.config.deploy.pages_project,
        domain: new URL(result.model.config.base_url).hostname,
        public_projects: JSON.stringify(projects),
        project_clone_origins: JSON.stringify(clone_origins(project_declarations(result.model.objects))),
        personal_origin: role_origin(result.model.config, "repo") ?? null,
        ...(revision !== undefined ? { infra_revision: String(revision) } : {}),
        worker_bundle,
        migration_runner: [process.execPath],
        work_owner_email: result.model.config.owner.email,
        nodes: Object.fromEntries(result.model.config.servers.filter(node => node.roles.some(role => ["repo", "api", "pipeline"].includes(role))).map(node => [node.id, { port:node_listener_port(node) }])),
        manage_access_service_token: process.env.ACCESS_TOKEN_MANAGED === "true" || !(process.env.ACCESS_CLIENT_ID || process.env.TF_VAR_access_client_id),
        large_assets: uploads.map(upload => ({ key: upload.key, file: upload.file, content_type: upload.content_type })),
    }, null, 2))
    writeFileSync(join(stage, "uploads.json"), JSON.stringify(uploads, null, 2))
    mkdirSync(join(root, ".cache/deploy"), { recursive: true })
    writeFileSync(join(root, ".cache/deploy/latest.json"), JSON.stringify({ pages_dir: pages, worker_bundle, var_file, uploads }, null, 2))
    return { pages_dir: pages, worker_bundle, var_file, uploads }
}

// Loads <root>/.env (variables already set in the shell win) and maps the personal-node secrets to Terraform
// variables, so each value is written once. Anything else prefixed TF_VAR_ is read by Terraform directly.
export function load_env(root: string): void {
    const file = join(root, ".env")
    if (process.env.JAZU_ENV_SCOPED !== "1" && existsSync(file)) process.loadEnvFile(file)
    if (process.env.AUTH_JWT_SECRET && !process.env.TF_VAR_auth_jwt_secret) process.env.TF_VAR_auth_jwt_secret = process.env.AUTH_JWT_SECRET
    if (process.env.PIPELINE_SECRET && !process.env.TF_VAR_pipeline_secret) process.env.TF_VAR_pipeline_secret = process.env.PIPELINE_SECRET
    for (const [name, variable] of [["GOOGLE_CLIENT_ID", "TF_VAR_google_client_id"], ["GOOGLE_CLIENT_SECRET", "TF_VAR_google_client_secret"], ["GOOGLE_ADMIN_SUB", "TF_VAR_google_admin_sub"], ["OWNER_CLAIM_HASH", "TF_VAR_owner_claim_hash"], ["ORIGIN_HMAC_SECRET", "TF_VAR_origin_hmac_secret"], ["ACCESS_CLIENT_ID", "TF_VAR_access_client_id"], ["ACCESS_CLIENT_SECRET", "TF_VAR_access_client_secret"], ["SERVER_AGENT_SECRET", "TF_VAR_server_agent_secret"]]) {
        if (process.env[name] && !process.env[variable]) process.env[variable] = process.env[name]
    }
    for (const name of ["ACCESS_SERVICE_TOKEN_ID", "WORK_FALLBACK_KEY", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"]) if (process.env[name] && !process.env[`TF_VAR_${name.toLowerCase()}`]) process.env[`TF_VAR_${name.toLowerCase()}`] = process.env[name]
}

function run(root: string, command: string, args: string[], env: NodeJS.ProcessEnv = {}, capture = false): string | void {
    const result = spawnSync(command, args, { cwd: root, stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit", encoding: "utf8", env: { ...process.env, ...env }, windowsHide: true })
    if (result.status !== 0) throw new Error(`${command} ${args[0] ?? ""} failed (${result.status ?? result.error?.message})`)
    if (capture) return result.stdout
}

function terraform(root: string, args: string[], execute = run, capture = false, env: NodeJS.ProcessEnv = {}): string | void {
    const source = fileURLToPath(new URL("../../../cloud/", import.meta.url)), workspace = join(root, ".cache/cloud/source"), copied: string[] = []
    const copy = (relative: string): void => {
        const directory = join(source, relative)
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            if (entry.isDirectory()) { if (!entry.name.startsWith(".")) copy(join(relative, entry.name)); continue }
            if (!entry.isFile() || !/\.(tf|sql|ts)$|\.lock\.hcl$/.test(entry.name)) continue
            const destination = join(workspace, "cloud", relative, entry.name)
            mkdirSync(join(destination, ".."), { recursive: true }); copyFileSync(join(directory, entry.name), destination)
            copied.push(join("cloud", relative, entry.name))
        }
    }
    copy("infra"); copy("db")
    const manifest = join(workspace, "CODE.json"), previous: unknown = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) : []
    if (Array.isArray(previous)) for (const file of previous) {
        if (typeof file !== "string" || copied.includes(file) || !/\.(tf|sql|ts)$|\.lock\.hcl$/.test(file)) continue
        const target = resolve(workspace, file), base = resolve(workspace)
        if (!target.startsWith(base + (process.platform === "win32" ? "\\" : "/"))) throw new Error("Terraform source manifest escapes its workspace")
        if (existsSync(target)) unlinkSync(target)
    }
    writeFileSync(manifest, JSON.stringify(copied))
    return execute(root, "terraform", [`-chdir=${join(workspace, "cloud/infra")}`, ...args], env, capture)
}

// Terraform resources each target covers (dependencies such as the R2 bucket come along automatically).
const targets: Record<string, string[]> = {
    pages: ["cloudflare_pages_project.site", "aws_s3_object.large_assets"],
    worker: ["cloudflare_workers_script.router", "cloudflare_workers_script_subdomain.router", "cloudflare_workers_route.router", "terraform_data.d1_migrations"],
}

export async function deploy(root: string, out: string, result: build_result, target: string, dry_run: boolean, options: { plan?: boolean, decision?: Deployment_Decision, execute?: typeof run, publish?: typeof wrangler_pages_deploy, repositories?: typeof publish_repository_sources, state?: Remote_State } = {}): Promise<void> {
    if (!["pages", "worker", "all"].includes(target)) throw new Error("target must be pages, worker or all")
    load_env(root)
    if (!options.plan && options.decision && !options.decision.apply && (!options.decision.publish || target === "worker")) {
        if (!dry_run) await (options.repositories ?? publish_repository_sources)(root, result.model.config.deploy.worker_name, { domain: new URL(result.model.config.base_url).hostname })
        console.log("Infrastructure and Pages are already current; repository metadata was checked")
        return
    }
    const stage = await prepare_deploy(root, out, result, undefined, undefined, options.decision?.revision)
    console.log(`Prepared Pages files, Worker bundle and Terraform variables; ${stage.uploads.length} large assets go to R2. See .cache/deploy/latest.json`)
    if (dry_run) {
        console.log(`Dry run: nothing applied. To preview the infrastructure changes run:\n  terraform -chdir=cloud/infra plan -var-file=${stage.var_file}`)
        return
    }
    if (!process.env.CLOUDFLARE_API_TOKEN) throw new Error("CLOUDFLARE_API_TOKEN is not set (shell or .env)")
    const flags = target === "all" ? [] : targets[target].map(item => `-target=${item}`)
    if (options.plan || options.decision?.apply !== false) {
        const backend = options.state ? await activate_state(options.state) : undefined
        terraform(root, backend?.init ?? ["init", "-input=false"], options.execute, false, backend?.env)
        if (backend?.migrate) { terraform(root, ["state", "push", "-lock=true", backend.migrate], options.execute, false, backend.env); finish_state_migration(root) }
        terraform(root, ["plan", "-input=false", `-var-file=${stage.var_file}`, ...flags], options.execute, false, backend?.env)
        if (options.plan) return
        terraform(root, ["apply", "-auto-approve", "-input=false", `-var-file=${stage.var_file}`, ...flags], options.execute, false, backend?.env)
        const outputs = terraform(root, ["output", "-json"], options.execute, true, backend?.env)
        if (typeof outputs !== "string") throw new Error("Terraform outputs could not be read; no generated credentials were written")
        persist_cloud_outputs(root, JSON.parse(outputs))
    } else console.log("Skipped infrastructure: deployed revision is equal or newer (use cloud force to override)")
    await (options.repositories ?? publish_repository_sources)(root, result.model.config.deploy.worker_name, { domain: new URL(result.model.config.base_url).hostname })
    if (target !== "worker" && options.decision?.publish !== false) {
        // Terraform has no resource for Pages direct-upload deployments, so this is the one remaining wrangler call.
        ;(options.publish ?? wrangler_pages_deploy)(root, stage.pages_dir, result.model.config.deploy.pages_project, ["--branch", "master"])
    }
}
