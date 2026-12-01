/* Only typed commands at a shell prompt control routing. Output can never execute a command. */
export type Network_Command = { kind: "switch", id?: string, cwd?: string } | { kind: "once", id: string, command: string }
export type Input_Part = { bytes: string } | { control: Network_Command }
const marker = "\x1b]133;A\x07"
export class Terminal_Control {
    #tail = ""
    #line = ""
    #valid = true
    #prompt = false
    output(chunk: string): string {
        let value = this.#tail + chunk; this.#tail = ""
        if (value.includes(marker)) { this.#prompt = true; this.#line = ""; this.#valid = true; value = value.split(marker).join("") }
        for (let length = Math.min(marker.length - 1, value.length); length > 0; length--) if (value.endsWith(marker.slice(0, length))) { this.#tail = value.slice(-length); return value.slice(0, -length) }
        return value
    }
    input(chunk: string): Input_Part[] {
        const parts: Input_Part[] = []; let bytes = ""
        const flush = () => { if (bytes) { parts.push({ bytes }); bytes = "" } }
        for (const character of chunk) {
            if (character === "\r" || character === "\n") {
                const control = this.#prompt && this.#valid ? command(this.#line) : null
                bytes += control ? "\x15\r" : character
                this.#line = ""; this.#valid = true; this.#prompt = false
                if (control) { flush(); parts.push({ control }) }
            } else {
                bytes += character
                if (character === "\x7f" || character === "\b") this.#line = [...this.#line].slice(0, -1).join("")
                else if (character === "\x15") this.#line = ""
                else if (character === "\x03") { this.#line = ""; this.#prompt = false }
                else if (character < " " || this.#line.length >= 8192) this.#valid = false
                else this.#line += character
            }
        }
        flush(); return parts
    }
}
function command(line: string): Network_Command | null {
    const swap = /^switchnet(?:\s+([a-z0-9-]+))?\s*$/.exec(line)
    if (swap) return { kind: "switch", ...(swap[1] ? { id: swap[1] } : {}) }
    const once = /^onnet\s+([a-z0-9][a-z0-9-]*)\s+(.+)$/.exec(line)
    if (once) return { kind: "once", id: once[1], command: once[2] }
    const cd = /^cd\s+\/net\/([a-z0-9][a-z0-9-]*)(\/[^\r\n]*)?\s*$/.exec(line)
    return cd ? { kind: "switch", id: cd[1], cwd: cd[2]?.trim() || "/" } : null
}
