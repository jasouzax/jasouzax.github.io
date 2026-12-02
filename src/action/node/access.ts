/* Node connection values stay private. New access entries append without copying existing environment values. */
import { closeSync, existsSync, lstatSync, openSync, readFileSync, unlinkSync, writeSync, chmodSync, constants, ftruncateSync, fsyncSync } from "node:fs"
import { resolve } from "node:path"
import { parseEnv } from "node:util"
import { validate_nodes } from "../../../shared/nodes.ts"
import { parse_target } from "./ssh.ts"
export function access_variable(id: string): string {
    validate_nodes([{ id, roles: [] }])
    return `SERVER_SSH_${id.toUpperCase().replace(/-/g, "_")}`
}
export function access_value(id: string, environment: NodeJS.ProcessEnv = process.env): string | undefined {
    const value = environment[access_variable(id)] ?? environment.SERVER_SSH
    if (value) parse_target(value)
    return value
}
export function access_literal(value: string): string {
    parse_target(value)
    for (const quote of ["'", '"', "`"]) {
        const literal = quote + value + quote
        if (!value.includes(quote) && parseEnv("ACCESS=" + literal).ACCESS === value) return literal
    }
    return `'base64:${Buffer.from(value).toString("base64")}'`
}
export function check_new_access(file:string,id:string,value?:string):void{
    const key=access_variable(id)
    if(existsSync(file)&&(!lstatSync(file).isFile()||lstatSync(file).isSymbolicLink()))throw Error("Private node access requires a regular environment file")
    const current=existsSync(file)?parseEnv(readFileSync(file,"utf8"))[key]:undefined
    if(current!==undefined&&(!value||JSON.stringify(parse_target(current))!==JSON.stringify(parse_target(value))))throw Error("Different access settings already exist for this node; preserve that association before provisioning another host")
}
export function append_access(file: string, id: string, value: string): { added: boolean } {
    const key = access_variable(id), literal = access_literal(value), path = resolve(file), lock = `${path}.jazu-access.lock`
    let guard: number
    try { guard = openSync(lock, "wx", 0o600) } catch { throw new Error("Another operation is changing private node access settings") }
    try {
        if (existsSync(path) && (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink())) throw new Error("Private node access requires a regular environment file")
        const original = existsSync(path) ? readFileSync(path, "utf8") : "", current = parseEnv(original)[key]
        if (current !== undefined) {
            if (JSON.stringify(parse_target(current)) !== JSON.stringify(parse_target(value))) throw new Error("Different access settings already exist for this node")
            return { added: false }
        }
        if (existsSync(path) && process.platform !== "win32") chmodSync(path, lstatSync(path).mode & 0o770)
        const descriptor = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0), 0o600)
        try { writeSync(descriptor, (original && !original.endsWith("\n") ? "\n" : "") + key + "=" + literal + "\n") }
        finally { closeSync(descriptor) }
        return { added: true }
    } finally { closeSync(guard); unlinkSync(lock) }
}

export function remove_access(file: string, id: string): void {
    const key = access_variable(id), lock = `${resolve(file)}.jazu-access.lock`
    const guard = openSync(lock, "wx", 0o600)
    try {
        if (!existsSync(file)) return
        if (!lstatSync(file).isFile() || lstatSync(file).isSymbolicLink()) throw Error("Private node access requires a regular environment file")
        const fd = openSync(file, constants.O_RDWR | (constants.O_NOFOLLOW ?? 0))
        try {
            const original = readFileSync(fd, "utf8")
            // Match complete dotenv assignments, including quoted multiline values, without rewriting other values.
            const entries = /^[\t ]*(?:export[\t ]+)?([A-Za-z_][A-Za-z0-9_]*)[\t ]*=[\t ]*(?:'[^']*'|"[^"]*"|`[^`]*`|[^\r\n]*)[^\r\n]*(?:\r?\n|$)/gm
            const output = original.replace(entries, (entry: string, name: string) => name === key ? "" : entry)
            if (parseEnv(output)[key] !== undefined) throw Error("The node access entry could not be removed safely")
            const before = parseEnv(original), after = parseEnv(output)
            delete before[key]
            if (JSON.stringify(before) !== JSON.stringify(after)) throw Error("Removing node access would change another private setting")
            if (output !== original) { const bytes = Buffer.from(output); writeSync(fd, bytes, 0, bytes.length, 0); ftruncateSync(fd, bytes.length); fsyncSync(fd) }
        } finally { closeSync(fd) }
    } finally { closeSync(guard); unlinkSync(lock) }
}
