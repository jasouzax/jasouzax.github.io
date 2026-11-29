/* Local D1 migrations run through D1's transactional batch API and share Wrangler's migration ledger. */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

export function sql_statements(sql: string): string[] {
    const statements: string[] = []
    let current = "", quote = "", comment = "", token = "", trigger = false, depth = 0
    const word = () => { if (token.toUpperCase() === "TRIGGER" && /\bCREATE\b/i.test(current)) trigger = true; if (trigger && ["BEGIN", "CASE"].includes(token.toUpperCase())) depth++; if (trigger && token.toUpperCase() === "END") depth--; token = "" }
    for (let index = 0; index < sql.length; index++) {
        const char = sql[index], next = sql[index + 1]
        if (comment === "line") { if (char === "\n") { comment = ""; current += "\n" }; continue }
        if (comment === "block") { if (char === "*" && next === "/") { comment = ""; index++; current += " " }; continue }
        if (quote) { current += char; if (char === quote) { if (next === quote) { current += next; index++ } else quote = "" }; continue }
        if (char === "-" && next === "-") { word(); comment = "line"; index++; continue }
        if (char === "/" && next === "*") { word(); comment = "block"; index++; continue }
        if (["'", '"', "`", "["].includes(char)) { word(); quote = char === "[" ? "]" : char; current += char; continue }
        if (/[a-z_]/i.test(char)) token += char
        else word()
        if (char === ";" && depth <= 0) { if (current.trim()) statements.push(current.trim()); current = ""; trigger = false; depth = 0 }
        else current += char
    }
    if (quote || comment === "block" || depth > 0) throw new Error("Incomplete SQL migration")
    if (current.trim()) statements.push(current.trim())
    return statements
}
type Local_D1 = { prepare(sql: string): { bind(...values: unknown[]): any, all(): Promise<{ results: any[] }> }, batch(statements: any[]): Promise<unknown> }
export async function migrate_local(db: Local_D1, directory: string): Promise<void> {
    await db.batch([db.prepare("CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)")])
    const applied = new Set((await db.prepare("SELECT name FROM d1_migrations").all()).results.map(row => row.name))
    for (const name of readdirSync(directory).filter(name => name.endsWith(".sql")).sort()) {
        if (applied.has(name)) continue
        const queries = sql_statements(readFileSync(join(directory, name), "utf8")).filter(query => !/^PRAGMA\s+foreign_keys\s*=/i.test(query))
        await db.batch([...queries.map(query => db.prepare(query)), db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").bind(name)])
    }
}
