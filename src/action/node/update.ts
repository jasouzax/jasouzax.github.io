import { transfer_content } from "./content.ts"
/* Runs on the managed Linux host as a standalone bundle. Tool output never enters the public response. */
import { execFile, execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { promisify, parseEnv } from "node:util"
import { existsSync, mkdirSync, openSync, closeSync, unlinkSync, realpathSync, statfsSync, cpSync, mkdtempSync, readdirSync, lstatSync, readFileSync, writeFileSync, rmSync } from "node:fs"
import { join, resolve, dirname, sep } from "node:path"
import { validate_nodes, type Node_Config } from "../../../shared/nodes.ts"
import { node_health } from "./health.ts"
import { command_failure, stream_command } from "./command.ts"
import { reusable_runtime, runtime_dockerfile } from "./runtime.ts"
import { container_build_mib } from "./storage.ts"
import { source_roots, source_files, public_source_name, source_layer_supported, source_layer } from "./source.ts"
import { role_environment, roles as registered_roles } from "../../../shared/protocol/role.ts"
import { node_secrets,node_environment } from "./secrets.ts"
import { service_active,service_operation } from "./service_manager.ts"
import { source_metadata } from "./source_metadata.ts"
import { add_onion_artifact } from "./artifacts.ts"

const execute = promisify(execFile)
export type Command = (file: string, args: string[], cwd: string, environment?: NodeJS.ProcessEnv) => Promise<string>
export const command: Command = async (file, args, cwd, environment) => {
    const timeout = file === "docker" && args[0] === "build" ? 60 * 60_000 : 20 * 60_000
    const env = { ...process.env, ...environment, GIT_TERMINAL_PROMPT: "0" }
    if (file === "docker" && args[0] === "build") return stream_command(file, args, cwd, env, timeout)
    try { return (await execute(file, args, { cwd, encoding: "utf8", maxBuffer: 4 * 1024 * 1024, timeout, env })).stdout.trim() }
    catch (error) { throw command_failure(file, error as NodeJS.ErrnoException & { stderr?: string, killed?: boolean }) }
}
export type Managed_Request = { operation: "status" | "update" | "disable", node: Node_Config, secrets?: string }
export type Managed_Status = { id: string, method: string, branch: string, commit: string, roles: string[], version: string, active: boolean, updated?: boolean, disabled?: boolean, available_mib: number }
const capture = async (run: Command, file: string, args: string[], cwd: string) => { try { return await run(file, args, cwd) } catch { return "" } }

export function site_volume(node: Node_Config, image: string): string { return `${node.deployment!.container}-site-${image.split(":").at(-1)}` }
export const container_environment = role_environment(registered_roles.map(role => role.name))
const environment_names = (node: Node_Config) => role_environment(node.roles)
export function container_args(node: Node_Config, image: string, environment: NodeJS.ProcessEnv = {}): string[] {
    const d = node.deployment!, name = d.container!
    const site=d.site_directory?"/site/site":"/site/code"
    const local = { id: node.id, roles: node.roles, ...(node.serve ? { serve: {...node.serve,...(d.site_directory?{host:"0.0.0.0"}:{})} } : {}) }
    return ["create", "--name", name, "--init", "--restart", "unless-stopped", "--label", `jazu.node=${node.id}`, "--memory", "2g", "--cpus", "1", "--pids-limit", "512", "--mount", `type=volume,src=${site_volume(node, image)},dst=/site`, "--mount", `type=volume,src=${name}-state,dst=${site}/.server`, "--mount", `type=volume,src=${name}-home,dst=/home/jazu`, ...environment_names(node).filter(key => environment[key] !== undefined).flatMap(key => ["--env", key]), "--env", "JAZU_LISTEN_HOST=0.0.0.0", ...(d.site_directory?["--env","JAZU_HTTP_PORT=8788"]:[]), "--env", `JAZU_NODE_ID=${node.id}`, "--env", `JAZU_ENGINE_BRANCH=${d.branch}`, "--env", `JAZU_SERVER_CONFIG=${site}/.server/server.json`, "--workdir", site, "--env", "SERVER_ROOT=/", ...(d.ports ?? ["127.0.0.1:8789:8788"]).flatMap(port => ["--publish", port]), image, "node", ...node.roles, `--config=${site}/.server/node-site.json`, `--config.servers=${JSON.stringify([local])}`, ...(d.origin ? [`--config.base_url=${d.origin}`, `--JAZU_ORIGIN=${d.origin}`] : [])]
}
export function bootstrap_program(node: Node_Config, remote: string, paths: {root:string,bundle:string,checkout:string,programs:string,content?:string,modules?:string,site?:string,config?:string} = {root:"/site/code",bundle:"/tmp/source.bundle",checkout:"/tmp/checkout",programs:"/opt/jazu/runtime/resources/app/build"}): string {
    const local = { id: node.id, roles: node.roles, ...(node.serve ? {serve:node.serve} : {}) }
    return `import fs from 'node:fs';import {execFileSync as run} from 'node:child_process';
${node.serve?.onion&&node.deployment!.site_directory?`if(process.getuid?.()===0){const uid=Number(run('id',['-u','jazu'],{encoding:'utf8'}).trim()),gid=Number(run('id',['-g','jazu'],{encoding:'utf8'}).trim());if(!uid||!Number.isInteger(uid)||!Number.isInteger(gid))throw Error('The image needs a non-root jazu user');if(fs.existsSync('/tmp/onion.tar')){const stat=fs.lstatSync('/tmp/onion.tar');if(!stat.isFile()||stat.isSymbolicLink())throw Error('Invalid onion archive');fs.chownSync('/tmp/onion.tar',uid,gid)}process.setgroups([]);process.setgid(gid);process.setuid(uid);}`:""}
const root=${JSON.stringify(paths.root)},site=${JSON.stringify(paths.site??(node.deployment!.site_directory?"/site/site":paths.root))};fs.mkdirSync(root,{recursive:true});fs.mkdirSync(site,{recursive:true});if(!fs.existsSync(root+'/.git')){run('git',['clone','--no-checkout','--branch',${JSON.stringify(node.deployment!.branch)},${JSON.stringify(paths.bundle)},${JSON.stringify(paths.checkout)}],{stdio:'pipe'});fs.cpSync(${JSON.stringify(paths.checkout)}+'/.git',root+'/.git',{recursive:true});fs.rmSync(${JSON.stringify(paths.checkout)},{recursive:true,force:true});run('git',['-C',root,'reset','--hard','HEAD'],{stdio:'pipe'});}
run('git',['-C',root,'remote','set-url','origin',${JSON.stringify(remote)}],{stdio:'pipe'});
const modules=${JSON.stringify(paths.modules ?? "/opt/jazu/runtime/resources/app/node_modules")};if(!fs.existsSync(modules))throw Error('Installed runtime dependencies are missing');if(!fs.existsSync(root+'/node_modules'))fs.symlinkSync(modules,root+'/node_modules',process.platform==='win32'?'junction':'dir');
if(fs.existsSync(${JSON.stringify(paths.content ?? "/tmp/content.tar")}))run('tar',['-xf',${JSON.stringify(paths.content ?? "/tmp/content.tar")},'-C',site],{stdio:'pipe'});
${node.serve?.onion?`if(fs.existsSync('/tmp/onion.tar')){run('tar',['-xf','/tmp/onion.tar','-C',site],{stdio:'pipe'});const secure=file=>{const stat=fs.lstatSync(file);if(stat.isSymbolicLink())throw Error('Onion keys must not be symlinks');fs.chmodSync(file,stat.isDirectory()?0o700:0o600);if(stat.isDirectory())for(const child of fs.readdirSync(file))secure(file+'/'+child)};secure(site+'/'+${JSON.stringify(node.serve.onion)});fs.rmSync('/tmp/onion.tar');}`:""}
fs.mkdirSync(site+'/.server',{recursive:true});const authored=${JSON.stringify(paths.config??"/tmp/node-site.json")};const config=JSON.parse(fs.readFileSync(fs.existsSync(authored)?authored:root+'/config.json','utf8'));config.servers=[${JSON.stringify(local)}];${node.deployment!.origin ? `config.base_url=${JSON.stringify(node.deployment!.origin)};` : ''}fs.writeFileSync(site+'/.server/node-site.json',JSON.stringify(config));
if(!fs.existsSync(site+'/.server/server.json'))fs.writeFileSync(site+'/.server/server.json',JSON.stringify({repos_dir:site+'/.server/repos',state_dir:site+'/.server',...(site!==root?{catalog_dir:site}:{}),site:{project:'jazu',dir:root,branch:${JSON.stringify(node.deployment!.branch)}}}));
const programs=${JSON.stringify(paths.programs)};if(fs.existsSync(programs)){fs.mkdirSync(root+'/build',{recursive:true});for(const entry of fs.readdirSync(programs,{withFileTypes:true})){const target=root+'/build/'+entry.name;if(fs.existsSync(target))continue;if(entry.isDirectory())fs.symlinkSync(programs+'/'+entry.name,target,process.platform==='win32'?'junction':'dir');else if(entry.isFile())fs.copyFileSync(programs+'/'+entry.name,target);}}`
}
const allowed_input = (path: string): boolean => {
        const name = path.split(/[\\/]/).at(-1)!
        if (!public_source_name(name)) return false
        if (lstatSync(path).isSymbolicLink()) throw new Error("Container source contains a symlink; refusing to include outside files")
        return true
}
function stage_context(source: string, programs = true): string {
    const parent = join(source, ".cache/node-update"); mkdirSync(parent, { recursive: true })
    const context = mkdtempSync(join(parent, "context-"))
    try {
        for (const name of source_roots) mkdirSync(join(context, name))
        const tracked = execFileSync("git", ["ls-tree", "-r", "-z", "HEAD", "--", ...source_roots, ...source_files], { cwd: source, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }).split("\0").filter(Boolean)
        const copied = new Set<string>()
        for (const entry of tracked) {
            const split = entry.indexOf("\t"), [mode, type, oid] = entry.slice(0, split).split(" "), name = entry.slice(split + 1)
            if (!name.split("/").every(public_source_name)) continue
            if (type !== "blob" || !["100644", "100755"].includes(mode) || !allowed_input(join(source, name))) throw new Error("Container source must contain only regular committed files")
            const bytes = readFileSync(join(source, name)), digest = createHash(oid.length === 64 ? "sha256" : "sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex")
            if (digest !== oid) throw new Error("Committed source changed during container packaging")
            const target = join(context, name); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, bytes, { mode: parseInt(mode, 8) & 0o777 }); copied.add(name)
        }
        if (source_files.some(name => !copied.has(name))) throw new Error("Container metadata files must be committed")
        const metadata=source_metadata(source)
        if(metadata){const file=join(context,"package.json"),manifest=JSON.parse(readFileSync(file,"utf8"));manifest.jazu_build={...manifest.jazu_build,source:metadata};writeFileSync(file,JSON.stringify(manifest))}
        mkdirSync(join(context, "build"))
        if (programs && existsSync(join(source, "build"))) for (const dir of readdirSync(join(source, "build"), { withFileTypes: true })) if (dir.isDirectory()) {
            for (const file of readdirSync(join(source, "build", dir.name), { withFileTypes: true })) if (file.isFile() && allowed_input(join(source, "build", dir.name, file.name))) {
                mkdirSync(join(context, "build", dir.name), { recursive: true }); cpSync(join(source, "build", dir.name, file.name), join(context, "build", dir.name, file.name))
            }
        }
        return context
    } catch (error) {
        const boundary = realpathSync(parent), target = realpathSync(context)
        if (target.startsWith(boundary + sep) && target === resolve(context)) rmSync(target, { recursive: true, force: true })
        throw error
    }
}
export async function manage_node(request: Managed_Request, run: Command = command, options: { minimum_mib?: number, wait?: () => Promise<void>, directory?: string, transfer?: typeof transfer_content, free_mib?: (root: string) => number, initial?: boolean, prepare_container?:(node:Node_Config)=>Promise<void>,health?:(node:Node_Config,commit:string)=>Promise<boolean> } = {}): Promise<Managed_Status> {
    validate_nodes([request.node])
    const node = request.node, d = node.deployment
    if (!d) throw new Error("Configure servers[].deployment before managing this node")
    if(request.operation === "disable") return (await import("./disable_host.ts")).disable_node(node, run, options.directory)
    if (!["status", "update"].includes(request.operation)) throw new Error("Unknown node operation")
    if(d.method==="exe")return(await import("./executable.ts")).manage_executable(request,run,options)
    const root = realpathSync(options.directory ?? d.directory)
    if(d.method==="script"&&d.site_directory&&process.getuid?.()===0&&!options.directory){
        const execute=run,quote=(value:string)=>"'"+value.replace(/'/g,"'\\''")+"'"
        run=(file,args,cwd,environment)=>["git","npm","node"].includes(file)?execute("su",["-s","/bin/sh","-c",["env","-i","PATH=/usr/local/bin:/usr/bin:/bin","HOME=/home/jazu","USER=jazu","GIT_TERMINAL_PROMPT=0",file,...args].map(quote).join(" "),"jazu"],cwd,environment):execute(file,args,cwd,environment)
    }
    if (root === "/" || realpathSync(await run("git", ["rev-parse", "--show-toplevel"], root)) !== root) throw new Error("Deployment directory must be the root of its own Git checkout")
    const git = (...args: string[]) => run("git", args, root)
    const before = await git("rev-parse", "HEAD"), branch = await git("branch", "--show-current")
    const space = () => { if (options.free_mib) return options.free_mib(root); const disk = statfsSync(root); return Math.floor(Number(disk.bavail) * Number(disk.bsize) / 1048576) }
    const available_mib = space()
    const init = d.init ?? "systemd"
    const system = (action: "stop"|"restart") => service_operation(d,action,run,root)
    const active = async () => d.method === "container" ? (await capture(run,"docker",["inspect","--format","{{.State.Running}}",d.container!],root)) === "true" : service_active(d,run,root)
    const status = async (updated = false): Promise<Managed_Status> => ({ id: node.id, method: d.method, branch: await git("branch", "--show-current"), commit: await git("rev-parse", "HEAD"), roles: node.roles, version: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version ?? "unknown", active: await active(), available_mib, updated })
    if (request.operation === "status") return status()
    // Git worktrees have a .git file; resolve Git's own directory without assuming its layout.
    const lock_path = resolve(root, await git("rev-parse", "--git-path", "jazu-update.lock"))
    let fd: number
    let changed = false, stopped = false, replaced = false, backup = "", created = false, was_active = false, target_before = before, context: string | undefined, sidecar_changed = false
    let reserve: string | undefined
    const release_reserve = () => { if (reserve && existsSync(reserve)) unlinkSync(reserve); reserve = undefined }
    const site_root = d.site_directory ? realpathSync(d.site_directory) : root
    const sidecar = join(site_root, ".server/node-site.json")
    const build_site = () => d.site_directory ? run("node", [join(root,"src/main.ts"), "make", "--config", sidecar], site_root) : run("npm", ["run", "build"], root)
    let previous_sidecar: Buffer | undefined
    let previous_env: Buffer | undefined, env_changed=false
    const node_env=join(site_root,".env")
    try { fd = openSync(lock_path, "wx", 0o600) } catch { throw new Error("Another update holds this checkout's lock; inspect it before retrying") }
    try {
    if(request.secrets!==undefined){
        if(!d.site_directory||d.env_file!==join(d.site_directory,".env")||node_secrets(node.roles,parseEnv(request.secrets))!==request.secrets)throw Error("Role secret refresh requires a managed node's scoped environment")
        if(!lstatSync(node_env).isFile()||lstatSync(node_env).isSymbolicLink())throw Error("The managed node environment must be a regular file")
        previous_env=readFileSync(node_env)
    }
        if (d.method === "script") {
            if (existsSync(join(site_root, ".server")) && lstatSync(join(site_root, ".server")).isSymbolicLink() || existsSync(sidecar) && lstatSync(sidecar).isSymbolicLink()) throw new Error("The managed configuration path must not be a symlink")
            previous_sidecar = existsSync(sidecar) ? readFileSync(sidecar) : undefined
        }
        was_active = await active()
        if (await git("status", "--porcelain", "--untracked-files=no")) throw new Error("Deployment has tracked edits; commit or resolve them before updating")
        const minimum = options.minimum_mib ?? 1024
        if (available_mib < minimum) throw new Error(`Update requires at least ${minimum} MiB free; ${available_mib} MiB available`)
        const files = d.env_files ?? (d.env_file ? [d.env_file] : []), default_env = join(root, ".env")
        const private_values = files.length ? Object.assign({}, ...files.map(file => parseEnv(readFileSync(file, "utf8")))) : { ...process.env, ...(existsSync(default_env) ? parseEnv(readFileSync(default_env, "utf8")) : {}) }
        const scoped_values=request.secrets===undefined?private_values:parseEnv(request.secrets)
        const environment: NodeJS.ProcessEnv = Object.fromEntries(environment_names(node).filter(key => scoped_values[key] !== undefined).map(key => [key, scoped_values[key]]))
        if ((d.health_url || d.method === "container") && (environment.ORIGIN_HMAC_SECRET ?? "").length < 32 || d.method === "container" && (environment.SERVER_AGENT_SECRET ?? "").length < 32) throw new Error("The selected host environment requires its node agent and origin secrets")
        if (d.method === "script" && init === "systemd") {
            const state = await run("systemctl", [...(d.service_scope === "user" ? ["--user"] : []), "show", "--property=LoadState", "--value", d.service!], root)
            if (state !== "loaded") throw new Error("The configured systemd service is not installed")
        }
        else if (d.method === "container") {
            await run("docker", ["version", "--format", "{{.Server.Version}}"], root)
            if (await run("docker", ["info", "--format", "{{.MemoryLimit}}"], root) !== "true") throw new Error("Docker memory limits are unavailable; enable the host memory cgroup controller and reboot before updating staging")
        }
        if(!options.initial)await git("fetch", "--no-tags", "origin", d.branch)
        const tip = options.initial?before:await git("rev-parse", "FETCH_HEAD")
        target_before = await git("rev-parse", `refs/heads/${d.branch}`)
        await git("merge-base", "--is-ancestor", target_before, tip)
        if (d.method === "script" && was_active) { await system("stop"); stopped = true }
        if (branch !== d.branch) { await git("switch", d.branch); changed = true }
        await git("merge", "--ff-only", tip); changed = true
        if (d.method === "script") {
            const site = JSON.parse(readFileSync(join(site_root,"config.json"), "utf8"))
            const nodes: Node_Config[] = site.servers ?? []
            const same_installation = (item: Node_Config) => item.id === node.id || item.deployment?.directory === d.directory
            site.servers = nodes.some(same_installation) ? nodes.map(item => same_installation(item) ? node : item) : [...nodes, node]
            if (d.origin) site.base_url = d.origin
            mkdirSync(join(site_root, ".server"), { recursive: true }); writeFileSync(sidecar, JSON.stringify(site)); sidecar_changed = true
            await run("npm", ["ci", "--no-audit", "--no-fund"], root)
            await build_site()
            if(request.secrets!==undefined){
                writeFileSync(node_env,node_environment(node,request.secrets),{mode:0o600});env_changed=true
            }
            stopped = true; await system("restart")
        } else {
            const image = `${d.image ?? `jazu-${node.id}`}:${tip.slice(0, 12)}`
            const base = was_active ? await reusable_runtime(root, d.container!, run) : undefined
            const delta = Boolean(base && await source_layer_supported(root, d.container!, run))
            const runtime_size = base ? Number(await capture(run, "docker", ["image", "inspect", "--format", "{{.Size}}", base], root)) : undefined
            const free = space(), minimum = options.minimum_mib ?? (delta ? 2048 : container_build_mib(runtime_size))
            if (free < minimum) throw new Error(`Container update requires at least ${minimum} MiB free for ${base ? "verified runtime reuse" : "a full native rebuild"}; ${free} MiB available`)
            context = stage_context(root, !base)
            reserve = join(root, ".cache/node-update", `rollback-${process.pid}.reserve`)
            writeFileSync(reserve, Buffer.alloc(64 * 1024 * 1024), { flag: "wx", mode: 0o600 })
            const revision = await git("log", "-1", "--format=%ct", "--", "cloud")
            if (delta) await source_layer(root, context, base!, image, revision, run)
            else {
                const dockerfile = base ? runtime_dockerfile(context, base) : undefined
                await run("docker", ["build", "--tag", image, "--build-arg", `JAZU_INFRA_REVISION=${revision}`, ...(dockerfile ? ["--file", dockerfile] : []), context], root)
            }
            for (const name of [...source_roots, ...source_files, "build", "Dockerfile.runtime"]) {
                const target = resolve(context, name)
                if (!target.startsWith(resolve(context) + sep)) throw new Error("Container context cleanup escaped its directory")
                rmSync(target, { recursive: true, force: true })
            }
            // The Git bundle carries committed public source; no host authored/private directory is mounted.
            const bundle = join(context, "source.bundle")
            await git("bundle", "create", bundle, `refs/heads/${d.branch}`)
            const remote = await git("config", "--get", "remote.origin.url")
            let remote_url: URL
            try { remote_url = new URL(remote) } catch { throw new Error("The node's origin must be a credential-free HTTPS or SSH URL") }
            if (!["https:", "ssh:"].includes(remote_url.protocol) || remote_url.password || remote_url.protocol === "https:" && remote_url.username || remote_url.search || remote_url.hash) throw new Error("The node's origin must be a credential-free HTTPS or SSH URL")
            const loader = `${d.container}-load-${process.pid}`
            const bootstrap = bootstrap_program(node, remote)
            const container_site=d.site_directory?"/site/site":"/site/code"
            await run("docker", ["create", "--name", loader,...(d.site_directory&&node.serve?.onion?["--user","0"]:[]), "--mount", `type=volume,src=${site_volume(node, image)},dst=/site`, "--mount", `type=volume,src=${d.container}-state,dst=${container_site}/.server`, "--entrypoint", "node", image, "--input-type=module", "-e", bootstrap], root)
            try {
                await run("docker", ["cp", bundle, `${loader}:/tmp/source.bundle`], root)
                if(d.site_directory){const authored=join(context,"node-site.json");writeFileSync(authored,readFileSync(join(site_root,"config.json")));await run("docker",["cp",authored,`${loader}:/tmp/node-site.json`],root)}
                // Private onion keys enter only the new site volume, after the image build is finished.
                if(d.site_directory&&node.serve?.onion){const artifacts={directory:context,files:[],checksums:{},branch:d.branch,commit:tip,dispose(){}};await add_onion_artifact(artifacts,site_root,node.serve.onion);await run("docker",["cp",join(context,"onion.tar"),`${loader}:/tmp/onion.tar`],root)}
                await run("docker", ["start", "--attach", loader], root)
                if (existsSync(join(site_root, "content"))) await (options.transfer ?? transfer_content)(site_root, context, loader, allowed_input,{file:"docker",args:["cp","-",`${loader}:${container_site}`]})
            } finally { await capture(run, "docker", ["rm", loader], root) }
            if (was_active) { await run("docker", ["stop", d.container!], root); stopped = true }
            const existing = await capture(run, "docker", ["inspect", "--format", "{{.Id}}", d.container!], root)
            if (existing) { backup = `${d.container}-previous-${process.pid}`; await run("docker", ["rename", d.container!, backup], root); replaced = true }
            await options.prepare_container?.(node)
            await run("docker", container_args(node, image, environment), root, environment); created = true
            await run("docker", ["start", d.container!], root)
        }
        // A fresh container renders its LAN site before publishing browser readiness.
        // Allow that cold start on small hosts while retaining the previous container.
        const readiness_attempts = d.method === "container" ? 150 : d.site_directory?90:30
        for (let attempt = 0; attempt < readiness_attempts; attempt++) {
            await (options.wait ?? (() => new Promise<void>(resolve => setTimeout(resolve, 2000))))()
            if (await active()) {
                // A second observation catches immediate restart loops.
                await (options.wait ?? (() => new Promise<void>(resolve => setTimeout(resolve, 2000))))()
                if (await active()) {
                    if(d.health_url&&!(options.health?await options.health(node,tip):await node_health(node,d.health_url,environment.ORIGIN_HMAC_SECRET!,{commit:tip})))continue
                    if(d.method==="container"&&request.secrets!==undefined){writeFileSync(node_env,request.secrets+`JAZU_NODE_ID=${node.id}\n`,{mode:0o600});env_changed=true}
                    const result=await status(true)
                    if(backup)await run("docker",["rm",backup],root).catch(()=>{/* Keep a retired container if cleanup fails after successful activation. */})
                    return result
                }
            }
        }
        throw new Error("Updated node did not become ready at the expected commit and roles")
    } catch (error) {
        release_reserve()
        let rollback_failed = false, source_deferred = false
        const attempt = async (restore: () => unknown) => { try { await restore() } catch { rollback_failed = true } }
        if (d.method === "container") {
            if (created) await attempt(() => run("docker", ["rm", "--force", d.container!], root))
            if (replaced) await attempt(() => run("docker", ["rename", backup, d.container!], root))
            if (stopped && was_active) await attempt(() => run("docker", ["start", d.container!], root))
        } else if (stopped) await attempt(() => system("stop"))
        if (changed) {
            if (d.method === "container" && space() < 256) { rollback_failed = true; source_deferred = true }
            else {
                await attempt(() => git("reset", "--keep", target_before))
                if (branch !== d.branch && branch) await attempt(() => git("switch", branch))
            }
        }
        if (sidecar_changed) await attempt(() => { if (previous_sidecar) writeFileSync(sidecar, previous_sidecar); else unlinkSync(sidecar) })
        if(env_changed&&previous_env)await attempt(()=>writeFileSync(node_env,previous_env!))
        if (changed && d.method === "script") {
            await attempt(() => run("npm", ["ci", "--no-audit", "--no-fund"], root))
            await attempt(build_site)
        }
        if (d.method === "script" && stopped && was_active) await attempt(() => system("restart"))
        throw new Error(`${error instanceof Error ? error.message : "Node update failed"}${rollback_failed ? source_deferred ? "; previous container retained or restored; source rollback deferred until 256 MiB is free" : "; automatic rollback failed: inspect the node before retrying" : "; previous application retained or restored"}`)
    } finally {
        release_reserve()
        closeSync(fd); unlinkSync(lock_path)
        if (context && existsSync(context)) {
            const boundary = realpathSync(join(root, ".cache/node-update")), target = realpathSync(context)
            if (target.startsWith(boundary + (process.platform === "win32" ? "\\" : "/")) && target === resolve(context)) rmSync(target, {recursive:true,force:true})
        }
    }
}
