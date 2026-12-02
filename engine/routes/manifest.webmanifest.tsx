import { manifest_json } from "../seo/files.tsx"
import type { Route_Context } from "./types.ts"
export function generate({ model, files, colors, brand }: Route_Context): void { files.set("manifest.webmanifest", manifest_json(model, colors, brand)) }
