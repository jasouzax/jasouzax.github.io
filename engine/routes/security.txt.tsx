import { security_txt } from "../seo/files.tsx"
import type { Route_Context } from "./types.ts"
export function generate({ model, files }: Route_Context): void {
    const security = security_txt(model)
    if (security) files.set("security.txt", security)
}
