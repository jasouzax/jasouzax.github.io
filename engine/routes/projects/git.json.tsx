import type { site_model } from "../../load/model.ts"
import type { output_files } from "../../style/theme.ts"
export function project_git(model: site_model, files: output_files): void {
    files.set("projects/git.json", JSON.stringify([...new Set(model.objects.filter(node => node.tag === "project" && (node.attrs.repo || node.children.some(child => child.tag === "pipeline"))).map(node => node.attrs.id))]))
}
