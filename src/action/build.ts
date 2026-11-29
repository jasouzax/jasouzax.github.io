/* Build artifacts from the installed application source, independently of authored site content. */
import type { flags } from "../cli/config.ts"
export async function build_command(root: string, flags: flags): Promise<string> {
    if (flags.extension) return (await import("./build/extension.ts")).ext_command(root)
    if (flags.container) throw new Error("Container packaging is awaiting its component implementation")
    return (await import("./build/native.ts")).native_build(root)
}
