#!/usr/bin/env node
/* Repository operator tools have a separate entry from the public action grammar. */
import { fileURLToPath } from "node:url"
const { register } = await import("tsx/esm/api")
register({ tsconfig: fileURLToPath(new URL("../../tsconfig.json", import.meta.url)) })
try {
    if (process.argv[2] === "completion") console.log((await import("../cli/registry/completion.ts")).completion_script(process.argv[3]))
    else await (await import("../commands.ts")).run_command(process.argv.slice(2))
}
catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1 }
