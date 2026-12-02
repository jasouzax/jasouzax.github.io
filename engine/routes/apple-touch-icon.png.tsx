import { icon_output } from "./icons/artifacts.ts"
import type { Route_Context } from "./types.ts"
export function generate(context: Route_Context): Promise<void> { return icon_output(context, "apple-touch-icon.png") }
