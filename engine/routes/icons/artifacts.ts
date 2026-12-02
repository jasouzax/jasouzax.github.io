import { icon_files } from "../../seo/cover.tsx"
import type { output_files } from "../../style/theme.ts"
import type { Route_Context } from "../types.ts"
export function icon_outputs(context: Route_Context): Promise<output_files> {
    return context.icons ??= (async () => { const files: output_files = new Map(); await icon_files(context.model, context.brand, files); return files })()
}
export async function icon_output(context: Route_Context, name: string): Promise<void> {
    const value = (await icon_outputs(context)).get(name)
    if (value !== undefined) context.files.set(name, value)
}
