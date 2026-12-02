import type { Route_Context } from "../types.ts"
export function generate({ files }: Route_Context): void {
    const security = files.get("security.txt")
    if (security !== undefined) files.set(".well-known/security.txt", security)
}
