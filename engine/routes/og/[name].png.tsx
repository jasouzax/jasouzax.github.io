import { cover_files } from "../../seo/cover.tsx"
import type { Route_Context } from "../types.ts"
export function generate({ model, files, colors }: Route_Context): Promise<void> { return cover_files(model, colors, files) }
