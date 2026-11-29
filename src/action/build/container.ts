/* Build a Linux image from a private-input-free source context; image startup uses the same native executable. */
import { spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { stage_application } from "./native.ts"
import { infra_revision } from "../cloud/revision.ts"

const source_root = fileURLToPath(new URL("../../../", import.meta.url))
export function prepare_container(source: string, directory: string): { context: string, args: string[] } {
    const revision = infra_revision(source), context = mkdtempSync(join(directory, "context-"))
    stage_application(source, context, revision, { dependencies: false })
    if (!existsSync(join(context, "Dockerfile")) || !existsSync(join(context, "package-lock.json"))) throw new Error("The installed application is missing its container recipe or dependency lock")
    const architecture = process.arch === "arm64" ? "arm64" : "amd64"
    return { context, args: ["build", "--platform", `linux/${architecture}`, "--tag", "jazu", "--build-arg", `JAZU_INFRA_REVISION=${revision}`, "--file", join(context, "Dockerfile"), context] }
}
export async function container_build(root: string): Promise<string> {
    if (spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], { windowsHide: true, stdio: "ignore" }).status !== 0) throw new Error("A running Docker engine is required for build container")
    const directory = join(root, ".cache/container"); mkdirSync(directory, { recursive: true })
    const { args } = prepare_container(source_root, directory)
    await new Promise<void>((resolve, reject) => {
        const child = spawn("docker", args, { cwd: root, windowsHide: true, stdio: "inherit" })
        child.once("error", reject); child.once("exit", code => code === 0 ? resolve() : reject(new Error(`Container build failed (${code})`)))
    })
    console.log("Container image ready: jazu"); return "jazu"
}
