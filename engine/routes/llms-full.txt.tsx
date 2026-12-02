import { llms_full_txt } from "../seo/llms.tsx"
import type { Route_Context } from "./types.ts"
export function generate({ model, files }: Route_Context): void {
    if (model.config.seo.llms.full) files.set("llms-full.txt", llms_full_txt(model))
}
