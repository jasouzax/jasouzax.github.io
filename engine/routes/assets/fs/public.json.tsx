import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import type { site_model } from "../../../load/model.ts"
import type { output_files } from "../../../style/theme.ts"
import { public_files, public_path, type Public_File } from "../../../../shared/content/public_files.ts"
import { blog_id } from "../../../tags/blog.tsx"

export function generate(model: site_model, files: output_files): void {
    const directories = new Set(["/srv/projects", "/srv/events", "/srv/blogs"]), entries: Public_File[] = []
    const confidential = model.objects.filter(object => object.tag === "project" && object.attrs.confidential === "true").map(object => `/srv/projects/${object.attrs.id}`)
    const parents = (path: string) => {
        for (let parent = path.slice(0, path.lastIndexOf("/")); parent !== "/srv"; parent = parent.slice(0, parent.lastIndexOf("/"))) directories.add(parent)
    }
    for (const object of model.objects) {
        if (object.attrs.private === "true" || object.attrs.confidential === "true" || !["project", "event", "blog"].includes(object.tag)) continue
        const path = `/srv/${object.tag}s/${object.tag === "blog" ? blog_id(object) : object.attrs.id}`
        if (public_path(path)) { directories.add(path); parents(path) }
    }
    for (const [path, source] of model.resources) {
        if (!public_path(path) || confidential.some(parent => path === parent || path.startsWith(parent + "/"))) continue
        const output = files.get(path.slice(1))
        const bytes = output === undefined ? readFileSync(source) : typeof output === "string" ? Buffer.from(output) : output
        parents(path)
        entries.push({ path, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") })
    }
    const manifest = public_files({ directories: [...directories].sort(), files: entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0) })
    files.set("assets/fs/public.json", JSON.stringify(manifest))
}
