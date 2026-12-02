import { llms_txt } from "../seo/llms.tsx"
import type { Route_Context } from "./types.ts"
export function generate({ model, files }: Route_Context): void { files.set("llms.txt", llms_txt(model)) }
