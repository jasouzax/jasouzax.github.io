/* Installed engine inputs belong to the executable's codebase, independently of the authored site's working directory. */
import { fileURLToPath } from "node:url"

export const source_root = fileURLToPath(new URL("../../", import.meta.url))
