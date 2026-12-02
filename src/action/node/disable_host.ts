/* Disable startup and stop processes while preserving application, configuration and volume data. */
import { closeSync, existsSync, lstatSync, openSync, realpathSync, readlinkSync, unlinkSync } from "node:fs"
import { join, resolve } from "node:path"
import { validate_nodes, type Node_Config, type Deployment_Config } from "../../../shared/nodes.ts"
import type { Command, Managed_Status } from "./update.ts"
import { service_active } from "./service_manager.ts"

export async function disable_service(d: Deployment_Config, run: Command, root: string): Promise<void> {
    const invoke = (file: string, args: string[]) => process.getuid?.() !== 0 && d.service_scope !== "user" ? run("sudo", ["-n", file, ...args], root) : run(file, args, root)
    if (d.init === "runit") {
        const active = `${d.runit_directory ?? "/var/service"}/${d.service}`, definition = `/etc/sv/${d.service}`
        let linked = false
        try {
            const stat = lstatSync(active)
            if (!stat.isSymbolicLink() || resolve(active, "..", readlinkSync(active)) !== definition) throw Error("The active runit service does not match its definition")
            linked = true
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error }
        if (linked) {
            await invoke("sv", ["down", active])
            await invoke("unlink", [active])
        }
    } else if (d.init === "openrc") {
        await invoke("rc-service", [d.service!, "stop"])
        await invoke("rc-update", ["del", d.service!, "default"])
    } else await invoke("systemctl", [...(d.service_scope === "user" ? ["--user"] : []), "disable", "--now", d.service!])
    if (await service_active(d, run, root)) throw Error("The node service is still running after disable")
}

export async function disable_node(node: Node_Config, run: Command, directory?: string): Promise<Managed_Status> {
    validate_nodes([node])
    const d = node.deployment!
    if (!d) throw Error("A deployment is required before disabling a node")
    const root = realpathSync(directory ?? d.directory)
    const metadata = join(root, ".git")
    // Privileged management must not ask root's Git to open a checkout owned by jazu.
    const git_directory = existsSync(metadata) && lstatSync(metadata).isDirectory() && !lstatSync(metadata).isSymbolicLink() ? metadata : undefined
    const lock = d.method === "exe" ? join(root, "jazu-update.lock") : git_directory ? join(git_directory, "jazu-update.lock") : resolve(root, await run("git", ["rev-parse", "--git-path", "jazu-update.lock"], root))
    let handle: number
    try { handle = openSync(lock, "wx", 0o600) } catch { throw Error("Another node operation is running") }
    try {
        if (d.method === "container") {
            const previous = await run("docker", ["inspect", "--format", "{{.HostConfig.RestartPolicy.Name}}", d.container!], root)
            await run("docker", ["update", "--restart=no", d.container!], root)
            try {
                await run("docker", ["stop", "--time", "30", d.container!], root)
                if (await run("docker", ["inspect", "--format", "{{.State.Running}}", d.container!], root) !== "false") throw Error("The node container is still running")
            } catch (error) { await run("docker", ["update", `--restart=${previous}`, d.container!], root).catch(() => {}); throw error }
        } else await disable_service(d, run, root)
        if (d.site_directory === `/opt/jazu/nodes/${node.id}/site`) {
            const service = `jazu-${node.id}-tunnel`, file = d.init === "openrc" ? `/etc/init.d/${service}` : d.init === "runit" ? `/etc/sv/${service}/run` : `/etc/systemd/system/${service}.service`
            if (existsSync(file)) await disable_service({ ...d, method: "script", service, service_scope: "system" }, run, root)
        }
        return { id: node.id, method: d.method, branch: d.branch, commit: "unknown", roles: node.roles, version: "unknown", active: false, disabled: true, available_mib: 0 }
    } finally { closeSync(handle); unlinkSync(lock) }
}
