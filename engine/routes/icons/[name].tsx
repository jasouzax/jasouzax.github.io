import { icon_outputs } from "./artifacts.ts"
import type { Route_Context } from "../types.ts"
export async function generate(context: Route_Context): Promise<void> {
    for (const [name, value] of await icon_outputs(context)) if (name.startsWith("icons/")) context.files.set(name, value)
}
