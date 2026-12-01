/* Reuse packaged dependencies only when the job's exact lock matches an immutable installation. */
import { accessSync, constants, existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync } from "node:fs"
import { join, relative, isAbsolute, dirname } from "node:path"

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
