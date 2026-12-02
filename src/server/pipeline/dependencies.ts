/* Reuse packaged dependencies only when the job's exact lock matches an immutable installation. */
import { accessSync, constants, existsSync, lstatSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync } from "node:fs"
import { join, relative, isAbsolute, dirname, basename, resolve } from "node:path"

// Only the ordinary frozen-lock install can be satisfied by an already validated immutable installation.
export function shareable_dependency_command(directory: string, step: { command: string, args: string[] }): boolean {
    if (!/^npm(?:\.cmd|\.exe)?$/i.test(basename(step.command)) || step.args[0] !== "ci" || step.args.slice(1).some(arg => !["--no-audit", "--no-fund"].includes(arg))) return false
    try {
        const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"))
        const lock = JSON.parse(readFileSync(join(directory, "package-lock.json"), "utf8")), installed = lock.packages?.[""]
        if (!installed) return false
        for (const key of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
            const entries = (value: Record<string, unknown> = {}) => JSON.stringify(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
            if (entries(manifest[key]) !== entries(installed[key])) return false
        }
        return !["preinstall", "install", "postinstall", "prepublish", "preprepare", "prepare", "postprepare"].some(name => manifest.scripts?.[name])
    } catch { return false }
}

export function borrow_runtime_dependencies(directory: string, step: { command: string, args: string[] }): boolean {
    if (!shareable_dependency_command(directory, step)) return false
    // Detach borrowed links before revalidating; a private installation is left to npm ci itself.
    detach_runtime_dependencies(directory)
    return link_runtime_dependencies(directory)
}

// npm installers may follow a top-level link and mutate the packaged runtime.
// Remove only the link itself; npm will create a private installation in its place.
export function detach_runtime_dependencies(directory: string): void {
    const modules = join(resolve(directory), "node_modules")
    if (runtime_dependencies_linked(directory)) rmSync(modules, { recursive: true, force: true })
}

export function prepare_dependency_command(directory: string, step: { command: string, args: string[] }): void {
    if (!/^npm(?:\.cmd|\.exe)?$/i.test(basename(step.command))) return
    if (!["ci", "install", "i", "clean-install", "ic", "install-clean", "isntall", "add"].includes(step.args[0] ?? "")) return
    // Commands targeting another project require that project's own installation policy.
    if (step.args.some(arg => /^(?:--(?:prefix|workspace|workspaces|global)(?:=|$)|-[gw])/.test(arg))) return
    detach_runtime_dependencies(directory)
}

export function link_runtime_dependencies(directory: string, installation = "/opt/jazu/runtime/resources/app"): boolean {
    const user = process.geteuid?.()
    if (process.platform !== "linux" || !user || existsSync(join(directory, "node_modules"))) return false
    try {
        if (!readFileSync(join(directory, "package-lock.json")).equals(readFileSync(join(installation, "package-lock.json")))) return false
        const boundary = realpathSync(installation), source = realpathSync(join(installation, "node_modules")), seen = new Set<string>(), parents = new Set<string>()
        const immutable = (path: string): boolean => {
            if (statSync(path).uid === user) return false
            try { accessSync(path, constants.W_OK); return false } catch { return true }
        }
        const parent_locked = (path: string): boolean => {
            if (parents.has(path)) return true
            if (!immutable(path)) return false
            const parent = dirname(path)
            if (parent !== path && !parent_locked(parent)) return false
            parents.add(path); return true
        }
        if (!immutable(join(installation, "package-lock.json")) || !parent_locked(boundary)) return false
        const inspect = (path: string): boolean => {
            // Packaging deduplicates large assets into sibling build directories; those targets need the same proof.
            const actual = realpathSync(path), within = relative(boundary, actual)
            if (isAbsolute(within) || within === ".." || within.startsWith("../")) return false
            if (!parent_locked(dirname(actual))) return false
            if (seen.has(actual)) return true
            if (seen.size >= 100000) return false
            seen.add(actual)
            const info = statSync(actual)
            if (!immutable(actual) || !info.isDirectory() && !info.isFile()) return false
            return !info.isDirectory() || readdirSync(actual).every(name => inspect(join(actual, name)))
        }
        if (!inspect(source)) return false
        symlinkSync(source, join(directory, "node_modules"), "dir")
        return true
    } catch { return false }
}

export function runtime_dependencies_linked(directory: string): boolean {
    try { return lstatSync(join(directory, "node_modules")).isSymbolicLink() } catch { return false }
}
