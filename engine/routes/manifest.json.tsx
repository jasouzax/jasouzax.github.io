import type { Route_Context } from "./types.ts"
export function generate({ files }: Route_Context): void {
    const manifest = files.get("manifest.webmanifest")
    if (manifest !== undefined) files.set("manifest.json", manifest)
}
