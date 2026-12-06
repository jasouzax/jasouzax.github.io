/* Source-only actions never run from a packaged application, even in a developer checkout. */
import { readFileSync } from "node:fs"

const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"))
export const packaged = (manifest.main === "src/cli/bootstrap.cjs" && Boolean(manifest.jazu_build)) || Boolean(process.versions.electron && !process.defaultApp)
export function require_source(action: string): void {
    if (packaged) throw new Error(`This is an executable, not a script; cannot run script/codebase actions (${action}). Use node src/main.ts ${action} in the source checkout.`)
}
export function version_details(): string {
    return `${manifest.version}\n${manifest.jazu_build ? `Built: ${manifest.jazu_build.built_at ?? "unknown"}\nRevision: ${manifest.jazu_build.source?.commit ?? manifest.jazu_build.infra_revision}` : "Build: source checkout"}`
}
