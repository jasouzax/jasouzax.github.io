import { realpathSync } from "node:fs"
import type { xml_node } from "../../../shared/content/xml.ts"
import { content_file } from "../resources.ts"
export function private_resources(content_dir: string, roots: xml_node[], hidden = new Set<string>()): Set<string> {
    const visit = (node: xml_node, private_parent: boolean, confidential: boolean): void => {
        const private_node = private_parent || node.attrs.private === "true", protected_page = confidential || node.attrs.confidential === "true"
        const protected_window = protected_page && node.tag === "window" && !/^(?:image|audio|video)\//.test(node.attrs.type ?? "")
        if (private_node || protected_window) for (const key of ["path", "media", "poster", "image", "profile", "cover", "photo", "audio"]) {
            const file = node.attrs[key] ? content_file(content_dir, node.attrs[key], node.file) : null
            if (file) hidden.add(realpathSync(file))
        }
        node.children.forEach(child => visit(child, private_node, protected_page))
    }
    roots.forEach(node => visit(node, false, false)); return hidden
}
