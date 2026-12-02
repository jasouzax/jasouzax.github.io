/* Sway uses i3's tree and command protocol over its own socket. */
import type { Command } from "./command.ts"
import { I3_Manager } from "./i3.ts"
import { tree_windows } from "./tree.ts"
export class Sway_Manager extends I3_Manager {
    constructor(run: Command) { super(run, "swaymsg") }
    override async windows() { return tree_windows(JSON.parse(await this.run("swaymsg", ["-r", "-t", "get_tree"])), true) }
}
