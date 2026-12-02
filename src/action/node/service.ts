/* Generate boot services from validated public paths; private values are read only by the launched node. */
import { validate_nodes } from "../../../shared/nodes.ts"
export type Init_System = "systemd" | "openrc" | "runit"
export type Service_File = { path: string, text: string, mode: number }
export type Service_Plan = { name: string, files: Service_File[], enable: string[][], disable: string[][] }
export type Service_Input = { id: string, directory: string, executable: string, args: string[], env_file?: string, suffix?: "tunnel",runit_directory?:string }
const shell = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'"
const unit = (value: string, expand = true) => '"' + value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%").replace(/\$/g, () => expand ? "$$" : "$") + '"'
export function detect_init(paths: Iterable<string>): Init_System {
    const available = new Set(paths)
    if (available.has("/run/systemd/system")) return "systemd"
    if (available.has("/sbin/openrc-run") || available.has("/usr/sbin/openrc-run")) return "openrc"
    if (available.has("/run/runit") || available.has("/etc/runit")) return "runit"
    throw new Error("No supported init system found; install systemd, OpenRC or runit")
}
export function service_plan(init: Init_System, input: Service_Input): Service_Plan {
    validate_nodes([{ id: input.id, roles: [] }])
    for (const value of [input.directory, input.executable, ...(input.env_file?[input.env_file]:[])]) if (!value.startsWith("/") || value.split("/").includes("..") || /[\x00-\x1f]/.test(value)) throw new Error("Service paths must be absolute and contain no control characters")
    if (input.args.some(value => /[\x00-\x1f]/.test(value))) throw new Error("Service arguments cannot contain control characters")
    if(input.suffix!==undefined&&input.suffix!=="tunnel")throw Error("Invalid service suffix")
    const name = `jazu-${input.id}${input.suffix?"-"+input.suffix:""}`, argv = [input.executable, ...input.args, ...(input.env_file?["--env",input.env_file]:[])]
    // The CLI dotenv reader handles the same syntax across all three init systems.
    // Never source a dotenv file as shell code.
    if (init === "systemd") return { name, files: [{ path: `/etc/systemd/system/${name}.service`, mode: 0o644,
        text: `[Unit]\nDescription=JAZU node ${input.id}\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nType=simple\nUser=jazu\nGroup=jazu\nWorkingDirectory=${unit(input.directory, false)}\nExecStart=${argv.map(value => unit(value)).join(" ")}\nRestart=on-failure\nRestartSec=5\nKillMode=control-group\nUMask=0077\n\n[Install]\nWantedBy=multi-user.target\n` }],
        enable: [["systemctl", "daemon-reload"], ["systemctl", "enable", "--now", name]], disable: [["systemctl", "disable", "--now", name]] }
    const command = argv.map(shell).join(" ")
    if (init === "openrc") return { name, files: [{ path: `/etc/init.d/${name}`, mode: 0o755,
        text: `#!/sbin/openrc-run\nname=${shell(name)}\ndescription='JAZU node'\ncommand=${shell(input.executable)}\ncommand_args=${shell(argv.slice(1).map(shell).join(" "))}\ncommand_user='jazu:jazu'\ndirectory=${shell(input.directory)}\nsupervisor=supervise-daemon\nrespawn_delay=5\numask=0077\ndepend() { need net; }\n` }],
        enable: [["rc-update", "add", name, "default"], ["rc-service", name, "start"]], disable: [["rc-service", name, "stop"], ["rc-update", "del", name, "default"]] }
    if (init !== "runit") throw new Error("Unknown init system")
    const active=input.runit_directory??"/var/service"
    if(!["/var/service","/etc/service","/run/runit/service"].includes(active))throw Error("Invalid active runit service directory")
    return { name, files: [{ path: `/etc/sv/${name}/run`, mode: 0o755,
        text: `#!/bin/sh\nset -eu\numask 077\ncd ${shell(input.directory)}\nexec chpst -u jazu:jazu ${command}\n` }],
        enable: [["ln", "-s", `/etc/sv/${name}`, `${active}/${name}`], ["sv", "up", `${active}/${name}`]], disable: [["sv", "down", `${active}/${name}`], ["rm", `${active}/${name}`]] }
}
