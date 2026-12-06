/* An explicit runtime allowlist prevents authored content, private settings and build caches from entering the application. */
import { packager } from "@electron/packager"
import { spawnSync } from "node:child_process"
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs"
import { basename, dirname, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { infra_revision } from "../cloud/revision.ts"
import { source_metadata } from "../node/source_metadata.ts"

const source_root = fileURLToPath(new URL("../../../", import.meta.url))
const forbidden = (input: string) => {const name=input.toLowerCase();return name === ".env" || name.startsWith(".env.") || name.startsWith(".dev.vars") || name === ".npmrc" || name.endsWith(".onion") || name === "server.json" || name.includes(".tfvars") || /(?:\.tfstate(?:\..*)?|\.tfplan)$/.test(name)}
function inside(root: string, file: string): boolean { const path = relative(root, file); return !path.startsWith(`..${sep}`) && path !== ".." && !path.startsWith(sep) && !/^[A-Za-z]:/.test(path) }
function copy_tree(source: string, destination: string, boundary: string, modules = false, parents = new Set<string>()): void {
    const name = basename(source)
    if (forbidden(name) || [".git", ".cache", ".terraform"].includes(name) || !modules && ["node_modules", "dist", "tests", "test", "user_data", "workspace", "home"].includes(name)) return
    const target = realpathSync(source)
    if (!inside(boundary, target)) throw new Error("Application input symlink escapes its runtime root")
    if(relative(boundary,target).split(/[\\/]/).some(part=>forbidden(part)||[".git",".cache",".terraform"].includes(part.toLowerCase())||!modules&&["user_data","workspace","home"].includes(part.toLowerCase())))throw Error("Application input symlink resolves to private runtime data")
    const stat = lstatSync(target)
    if (stat.isDirectory()) {
        if (parents.has(target)) throw new Error("Application input contains a symlink cycle")
        const next = new Set(parents); next.add(target); mkdirSync(destination, { recursive: true })
        for (const entry of readdirSync(target)) copy_tree(join(target, entry), join(destination, entry), boundary, modules, next)
    } else if (stat.isFile()) { mkdirSync(dirname(destination), { recursive: true }); copyFileSync(target, destination) }
}
export function stage_application(source: string, stage: string, revision: number, options: { dependencies?: boolean } = {}): void {
    source = realpathSync(source); stage = resolve(stage)
    if (inside(source, stage) && !relative(source, stage).startsWith(`.cache${sep}`)) throw new Error("Native staging must be outside source or inside its ignored .cache")
    mkdirSync(stage, { recursive: true })
    for (const name of ["src", "shared", "engine", "desk", "cloud", "extension"]) if (existsSync(join(source, name))) copy_tree(join(source, name), join(stage, name), source)
    // Only ready-to-run program artifacts at each build root are needed; vendor trees and toolchains are excluded.
    if (existsSync(join(source, "build"))) for (const entry of readdirSync(join(source, "build"), { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        for (const file of readdirSync(join(source, "build", entry.name), { withFileTypes: true })) if (file.isFile() && !forbidden(file.name)) {
            mkdirSync(join(stage, "build", entry.name), { recursive: true }); copyFileSync(join(source, "build", entry.name, file.name), join(stage, "build", entry.name, file.name))
        }
    }
    if (options.dependencies !== false) {
        if (!existsSync(join(source, "node_modules"))) throw new Error("Run npm ci in the codebase before building the executable")
        copy_tree(join(source, "node_modules"), join(stage, "node_modules"), realpathSync(join(source, "node_modules")), true)
    }
    copyFileSync(join(source, "tsconfig.json"), join(stage, "tsconfig.json"))
    for (const name of ["package-lock.json", "Dockerfile", ".dockerignore"]) if (existsSync(join(source, name))) copyFileSync(join(source, name), join(stage, name))
    const manifest = JSON.parse(readFileSync(join(source, "package.json"), "utf8"))
    writeFileSync(join(stage, "package.json"), JSON.stringify({ name: "jazu", version: manifest.version, private: true, type: "module", main: "src/cli/bootstrap.cjs", dependencies: manifest.dependencies, optionalDependencies: manifest.optionalDependencies, jazu_build: { built_at: new Date().toISOString(), infra_revision: revision, ...(source_metadata(source)?{source:source_metadata(source)}:{}) } }, null, 2))
}
export function compile_program(source: string, input: string, output: string, compiler?: string, flags: string[] = []): void {
    const local = join(source, ".cache/toolchain")
    const candidates = compiler ? [compiler] : [...(existsSync(local) ? readdirSync(local).map(name => join(local, name, process.platform === "win32" ? "zig.exe" : "zig")) : []), "zig", "cc", "clang"]
    const selected = candidates.find(candidate => spawnSync(candidate, basename(candidate).startsWith("zig") ? ["version"] : ["--version"], { stdio: "ignore", windowsHide: true }).status === 0)
    if (!selected) throw new Error("Install a C compiler (Zig, clang or cc) to build the native jazu launcher")
    const args = [...(basename(selected).startsWith("zig") ? ["cc"] : []), "-O2", "-s", ...flags, join(source, input), "-o", output]
    const result = spawnSync(selected, args, { stdio: "inherit", windowsHide: true })
    if (result.status !== 0) throw new Error("Native launcher compilation failed")
}
export function compile_launcher(source: string, output: string, compiler?: string): void { compile_program(source, "src/cli/launcher.c", output, compiler) }
export function compile_windows_pty(source: string, output: string, compiler?: string): void { compile_program(source, "shared/host/pty_win.c", output, compiler, ["-municode"]) }
export async function native_build(root: string, options: { source?: string, compiler?: string } = {}): Promise<string> {
    const source = resolve(options.source ?? source_root), directory = join(root, ".cache/native")
    mkdirSync(directory, { recursive: true })
    const work = mkdtempSync(join(directory, "build-")), stage = join(work, "app"), artifact = join(work, "jazu")
    stage_application(source, stage, infra_revision(source)); mkdirSync(artifact)
    if (process.platform === "win32") compile_windows_pty(source, join(stage, "shared/host/pty_win.exe"), options.compiler)
    const manifest = JSON.parse(readFileSync(join(source, "package.json"), "utf8")), version = manifest.dependencies.electron
    const applications = await packager({ dir: stage, out: join(work, "package"), name: "jazu-runtime", executableName: "jazu-runtime", electronVersion: version, platform: process.platform as "win32" | "linux" | "darwin", arch: process.arch as "x64" | "arm64", asar: false, prune: true, overwrite: false })
    if (applications.length !== 1) throw new Error("Native build must produce exactly one host application")
    const destination = join(artifact, "runtime")
    if (!inside(realpathSync(work), realpathSync(applications[0])) || !inside(realpathSync(work), resolve(destination))) throw new Error("Packaged application move escapes its build directory")
    renameSync(applications[0], destination)
    compile_launcher(source, join(artifact, process.platform === "win32" ? "jazu.exe" : "jazu"), options.compiler)
    writeFileSync(join(artifact, "BUILD.json"), JSON.stringify({ version: manifest.version, platform: process.platform, arch: process.arch, infra_revision: infra_revision(source), ...(source_metadata(source)?{source:source_metadata(source)}:{}) }, null, 2))
    console.log(`Native application ready: ${artifact}`)
    return artifact
}
