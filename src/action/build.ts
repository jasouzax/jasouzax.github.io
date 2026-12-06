/* Build artifacts from the installed application source, independently of authored site content. */
import type { flags } from "../cli/config.ts"
import type { Action_Request } from "../cli/parse.ts"
import { require_source } from "../cli/source.ts"
import { operator_arguments, run_helper, run_program, source_root } from "./operator.ts"
import { join } from "node:path"
export async function build_command(root: string, flags: flags, request?: Action_Request): Promise<string> {
    require_source("build")
    const parsed = operator_arguments(request ?? { action: "build", modifiers: [], operands: [], values: {} }, flags)
    root = parsed.root; flags = parsed.flags
    const words = parsed.words, forwarded = [...(request?.operands ?? []), ...(request?.args ?? [])]
    if (flags.gui) { const directory = await (await import("../gui/build.ts")).build_gui(root); console.log(`GUI helpers ready: ${directory}`); return directory }
    if (flags.clean) { await (await import("./operator/clean.ts")).clean_command(root, flags); return "clean" }
    if (flags.pack) { await (await import("./operator/pack.ts")).pack_command(root, String(flags.out_file ?? words[0] ?? "codebase.zip"), words.slice(1)); return "pack" }
    if (flags.icons) { (await import("./operator/icons.ts")).icons_command(root, words); return "icons" }
    if (flags.artifacts) { await run_helper("src/action/build/program_artifacts.ts", forwarded, root); return "artifacts" }
    if (flags.layers) { await run_helper("src/action/operator/container/layers.ts", forwarded, root); return "layers" }
    if (flags.registry) { await run_helper("src/action/operator/container/publish_registry.ts", forwarded, root); return "registry" }
    if (flags.toolbar) { await run_program("python", [join(source_root, "src/action/operator/import_xp_toolbar.py"), ...forwarded], root); return "toolbar" }
    if (flags.release) { await run_program("sh", [join(source_root, "src/action/operator/container/release.sh"), ...forwarded], root); return "release" }
    if (flags.extinstall || flags.extremove) { await run_helper("extension/host/install.ts", [...(flags.extremove ? ["--uninstall"] : []), ...forwarded], root); return "extension host" }
    if (flags.extension) return (await import("./build/extension.ts")).ext_command(root)
    if (flags.container) return (await import("./build/container.ts")).container_build(root)
    return (await import("./build/native.ts")).native_build(root)
}
