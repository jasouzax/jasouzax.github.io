/** Executable MIME graph. Breadth-first search prefers direct routes and never revisits a MIME. */
import { normalize_mime } from "../../shared/conversions.ts"
export { conversion_route as route, normalize_mime } from "../../shared/conversions.ts"
export type Options = Record<string, string>
export type Field = { key: string, label: string, value: string, type?: "number" | "text", min?: string, max?: string, step?: string }
export type Converter = { id: string, from: string, to: string, extension: string, fields?: Field[], run: (file: Blob, options: Options, signal: AbortSignal) => Promise<Blob> }
export async function execute(path: readonly Converter[], source: Blob, options: Options, signal: AbortSignal): Promise<Blob> {
    let output = source
    for (const edge of path) {
        signal.throwIfAborted()
        try {
            output = await edge.run(output, options, signal)
            signal.throwIfAborted()
            if (normalize_mime(output.type) !== edge.to) throw new Error(`Expected ${edge.to}, received ${output.type}`)
        } catch (error) {
            signal.throwIfAborted()
            throw new Error(`${edge.id} (${edge.from} → ${edge.to}): ${String(error)}`)
        }
    }
    return output
}
