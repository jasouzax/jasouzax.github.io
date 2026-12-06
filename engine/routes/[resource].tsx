import { readFileSync } from "node:fs"
import type { site_model } from "../load/model.ts"
import type { output_files } from "../style/theme.ts"
import { generate as public_files } from "./assets/fs/public.json.tsx"
export function generate(model: site_model, files: output_files): void {
    for (const [url, source] of model.resources) files.set(url.slice(1), readFileSync(source))
    public_files(model, files)
}
