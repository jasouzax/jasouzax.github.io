/* Discover independent public/private files, apply in-memory overrides and isolate action environments. */
import { existsSync, readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { parseEnv } from "node:util"
import { default_config, load_config, resolve_config, type site_config } from "../../shared/config.ts"
import { action_def } from "./registry.ts"
import type { Invocation } from "./parse.ts"

export type flags = Record<string, string | boolean>
export type Loaded_Config = { root: string, config_file?: string, env_file?: string, settings: site_config, private_values: Record<string, string>, overrides: Record<string, string> }
function find_file(name: string, explicit: string | undefined, root: string, home: string): string | undefined {
    const files = explicit ? [resolve(root, explicit)] : [join(root, name), join(home, ".config", "jazu", name)]
    const found = files.find(file => existsSync(file) && statSync(file).isFile())
    if (!found && explicit) throw new Error(`The selected ${name} file does not exist`)
    return found
}
export async function load_cli_config(invocation: Invocation, root = process.cwd(), home = homedir()): Promise<Loaded_Config> {
    root = resolve(String(invocation.actions.find(request => request.values.root)?.values.root ?? root))
    const needs_site = invocation.actions.some(request => !["help", "version", "build"].includes(request.action) && !(request.action === "test" && request.modifiers.some(word => ["ts", "engine", "components"].includes(word))))
    const config_file = needs_site || invocation.options.config ? find_file("config.json", invocation.options.config, root, home) : undefined
    const needs_secrets = invocation.actions.some(request => action_def(request.action).env.length)
    const env_file = needs_secrets || invocation.options.env ? find_file(".env", invocation.options.env, root, home) : undefined
    const settings = config_file ? await load_config(root, { file: config_file, overrides: invocation.config }) : resolve_config(default_config, invocation.config)
    if (!config_file && invocation.actions.some(request => ["make", "serve", "cloud"].includes(request.action))) throw new Error("Missing config.json in the working directory or ~/.config/jazu")
    const parsed = needs_secrets && env_file ? parseEnv(readFileSync(env_file, "utf8")) : {}
    const private_values = Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
    return { root, config_file, env_file, settings, private_values, overrides: invocation.config }
}
const system_variables = new Set(["PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMDATA", "USER", "USERNAME", "LOGNAME", "SHELL", "DISPLAY", "JAZU_VIRTUAL_DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "DBUS_SESSION_BUS_ADDRESS", "LANG", "TZ", "TERM", "COLORTERM", "CI", "NODE_ENV", "NO_COLOR", "FORCE_COLOR", "NPM_EXECPATH", "NPM_NODE_EXECPATH", "LD_LIBRARY_PATH", "DYLD_LIBRARY_PATH", "SSL_CERT_FILE", "SSL_CERT_DIR"])
export function refresh_private_config(action: string, loaded: Loaded_Config): Loaded_Config {
    if (!action_def(action).env.length || !loaded.env_file) return loaded
    const parsed = parseEnv(readFileSync(loaded.env_file, "utf8"))
    return { ...loaded, private_values: Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string")) }
}
export function action_environment(action: string, loaded: Loaded_Config, overrides: Record<string, string> = {}, inherited: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    const allowed = action_def(action).env
    const declared = (key: string): boolean => allowed.some(name => name.endsWith("*") ? key.startsWith(name.slice(0, -1)) : key === name)
    const output: NodeJS.ProcessEnv = {}
    const compositor = new Set(["I3SOCK", "SWAYSOCK", "HYPRLAND_INSTANCE_SIGNATURE", "XDG_SESSION_TYPE"])
    for (const [key, value] of Object.entries(inherited)) if (value !== undefined && (key.toUpperCase() === "USERDOMAIN" || system_variables.has(key.toUpperCase()) || compositor.has(key.toUpperCase()) || key.startsWith("LC_") || declared(key))) output[key] = value
    for (const [key, value] of Object.entries(loaded.private_values)) if (declared(key) && inherited[key] === undefined) output[key] = value
    for (const [key, value] of Object.entries(overrides)) if (declared(key)) output[key] = value
    output.JAZU_ENV_SCOPED = "1"
    if (loaded.env_file) output.JAZU_ENV_FILE = loaded.env_file
    return output
}
export async function with_environment<T>(environment: NodeJS.ProcessEnv, run: () => Promise<T>): Promise<T> {
    const saved = { ...process.env }
    for (const key of Object.keys(process.env)) delete process.env[key]
    Object.assign(process.env, environment)
    try { return await run() }
    finally { for (const key of Object.keys(process.env)) delete process.env[key]; Object.assign(process.env, saved) }
}
