import type { site_model } from "../load/model.ts"
import type { output_files } from "../style/theme.ts"
import type { brand } from "../seo/cover.tsx"
export type Route_Context = { model: site_model, files: output_files, colors: [string, string], brand: brand, inline_css: string, boot: string, icons?: Promise<output_files> }
export type Route = { source: string, generate: (context: Route_Context) => void | Promise<void> }
