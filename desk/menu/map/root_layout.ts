/** The root template is a one-time seed; existing documents are never replaced. */
import type { Map_Document } from "./document.ts"
import type { Map_Graph } from "./model.ts"
export type Root_Labels = { user: string, configurations: string, system: string, environment: string, media: string }
export function seed_root_layout(document: Map_Document, graph: Map_Graph, labels: Root_Labels): boolean {
    if (Object.keys(document.positions).length || Object.keys(document.routes).length || document.decorations.length) return false
    const groups = [
        { id: 0, text: labels.user, x: 0, y: 0, width: 320, height: 440 },
        { id: 2, text: labels.configurations, x: 320, y: 0, width: 400, height: 120 },
        { id: 3, text: labels.system, x: 320, y: 120, width: 200, height: 320 },
        { id: 1, text: labels.environment, x: 520, y: 120, width: 200, height: 320 },
        { id: 5, text: labels.media, x: 720, y: 0, width: 320, height: 440 },
    ]
    for (const group of groups) if (!document.decorations.some(item => item.id === `root-group-${group.id}`)) {
        const { id, ...bounds } = group
        document.decorations.push({ ...bounds, id: `root-group-${id}`, kind: "rectangle", color: "#56b7c7", border: "primary", fill: false })
    }
    const entries: [string, number, number, number?, number?][] = [
        ["home", 40, 40, 240, 320], ["root", 40, 360, 240], ["etc", 360, 40, 120], ["opt", 560, 40, 120],
        ...["proc", "sys", "run", "tmp", "dev", "var"].map((name, i): [string, number, number, number] => [name, 360, 160 + i * 40, 120]),
        ...["usr", "lib", "bin", "sbin", "srv", "boot"].map((name, i): [string, number, number, number] => [name, 560, 160 + i * 40, 120]),
        ["media", 760, 40, 240, 320], ["mnt", 760, 360, 240],
    ]
    for (const [name, x, y, width = 160, height = 40] of entries) {
        const id = graph.nodes.find(node => node.name === name)?.id || `file:/${name}`
        document.positions[id] ||= { x, y, width, height, ...(name === "home" || name === "media" ? { preview: true } : {}) }
    }
    return true
}
