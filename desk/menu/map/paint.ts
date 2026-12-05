import type { Placement } from "./document.ts"
export function node_paint(host: HTMLElement, at?: Placement): void {
    host.style.setProperty("--map-node-border", at?.border === "none" ? "transparent" : !at?.border || at.border === "primary" ? "var(--map-primary)" : at.border)
    host.style.setProperty("--map-node-background", at?.background === "none" ? "transparent" : !at?.background || at.background === "primary" ? "var(--panel)" : at.background)
}
