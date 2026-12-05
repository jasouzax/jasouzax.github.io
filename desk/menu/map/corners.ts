/** Corners sharing another box boundary become square, including T and four-way joins. */
import type { Box } from "./placement.ts"
export function joined_corners(box: Box, others: Box[]): boolean[] {
    return [[box.x, box.y], [box.x + box.width, box.y], [box.x + box.width, box.y + box.height], [box.x, box.y + box.height]].map(([x, y]) =>
        others.some(other => other !== box && (
            (x === other.x || x === other.x + other.width) && y >= other.y && y <= other.y + other.height ||
            (y === other.y || y === other.y + other.height) && x >= other.x && x <= other.x + other.width)))
}
/** Each directory is its own world: nested tiles must never join their parent frame. */
export function paint_corners(world: HTMLElement): void {
    const items = [...world.children].filter((item): item is HTMLElement => item instanceof HTMLElement && item.matches(".desk_map_node, .desk_map_subdesk_node, .desk_map_decoration_rectangle"))
    const boxes = items.map(item => ({ x: parseFloat(item.style.left), y: parseFloat(item.style.top), width: parseFloat(item.style.width), height: parseFloat(item.style.height) }))
    items.forEach((item, index) => { item.style.borderRadius = joined_corners(boxes[index], boxes).map(joined => joined ? "0px" : "var(--map-border-radius)").join(" ") })
}
