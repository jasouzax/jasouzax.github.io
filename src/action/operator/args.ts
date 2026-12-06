/* Repository-tool argument parsing is independent of the public action grammar. */

import type { flags } from "../../cli/config.ts"

export function parse_args(args: string[]): { words: string[], flags: flags } {
    const words: string[] = []
    const flags: flags = {}
    for (let index = 0; index < args.length; index++) {
        const arg = args[index]
        if (!arg.startsWith("--")) {
            words.push(arg)
            continue
        }
        const name = arg.slice(2)
        const next = args[index + 1]
        if (next && !next.startsWith("--") && ["out", "host", "port", "root", "date", "out_file", "target", "overlay", "state_file", "commit", "message", "config", "role", "project", "branch", "base_url", "pages_project", "assets_bucket", "repositories_worker", "report"].includes(name)) {
            flags[name] = next
            index++
        } else flags[name] = true
    }
    return { words, flags }
}
