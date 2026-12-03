/** Genuine FFmpeg WASM; each run owns its worker and cancellation terminates it. */
import type { Converter, Field, Options } from "./graph.ts"
import { media_routes } from "../../shared/conversions.ts"
export { media_formats } from "../../shared/conversions.ts"
export const media_fields: Field[] = [
    { key: "media_start", label: "Trim start (seconds)", value: "0", type: "number", min: "0", step: "0.01" },
    { key: "media_duration", label: "Duration (0 = remainder)", value: "0", type: "number", min: "0", step: "0.01" },
    { key: "media_width", label: "Width (0 = original)", value: "0", type: "number", min: "0", step: "2" },
    { key: "media_quality", label: "Video compression (CRF 0–51)", value: "23", type: "number", min: "0", max: "51" },
    { key: "media_bitrate", label: "Audio bitrate (kbps)", value: "128", type: "number", min: "32", max: "320" },
    { key: "media_crop", label: "Crop (width:height:x:y, blank = all)", value: "" },
    { key: "media_rotation", label: "Clockwise rotation (0, 90, 180, 270)", value: "0", type: "number", step: "90" },
    { key: "media_flip", label: "Flip (horizontal or vertical, blank = none)", value: "" },
    { key: "media_brightness", label: "Brightness (−1 to 1)", value: "0", type: "number", min: "-1", max: "1", step: "0.05" },
    { key: "media_contrast", label: "Contrast (0–2)", value: "1", type: "number", min: "0", max: "2", step: "0.05" },
    { key: "media_saturation", label: "Saturation (0–3)", value: "1", type: "number", min: "0", max: "3", step: "0.05" },
]
export function media_args(extension: string, options: Options): string[] {
    const number = (key: string, fallback: number, min: number, max: number) => {
        const value = Number(options[key] || fallback)
        if (!Number.isFinite(value) || value < min || value > max) throw new Error(`Invalid ${key}`)
        return value
    }
    const start = number("media_start", 0, 0, 86400), duration = number("media_duration", 0, 0, 86400)
    const width = number("media_width", 0, 0, 8192), crf = number("media_quality", 23, 0, 51), bitrate = number("media_bitrate", 128, 32, 320)
    if (!Number.isInteger(width) || width % 2) throw new Error("Width must be an even integer")
    const args = ["-i", "input", "-ss", String(start)]
    if (duration) args.push("-t", String(duration))
    if (["mp3", "wav", "ogg", "flac", "m4a"].includes(extension)) {
        args.push("-vn")
        if (extension !== "wav" && extension !== "flac") args.push("-b:a", `${bitrate}k`)
    } else {
        const filters: string[] = []
        if (options.media_crop) {
            if (!/^\d+:\d+:\d+:\d+$/.test(options.media_crop)) throw new Error("Crop must be width:height:x:y")
            filters.push(`crop=${options.media_crop}`)
        }
        const rotation = number("media_rotation", 0, 0, 270)
        if (rotation % 90) throw new Error("Rotation must be a multiple of 90")
        if (rotation === 90) filters.push("transpose=1")
        if (rotation === 180) filters.push("hflip", "vflip")
        if (rotation === 270) filters.push("transpose=2")
        if (options.media_flip) {
            if (!["horizontal", "vertical"].includes(options.media_flip)) throw new Error("Invalid flip")
            filters.push(options.media_flip === "horizontal" ? "hflip" : "vflip")
        }
        if (width) filters.push(`scale=${width}:-2`)
        const brightness = number("media_brightness", 0, -1, 1), contrast = number("media_contrast", 1, 0, 2), saturation = number("media_saturation", 1, 0, 3)
        if (brightness !== 0 || contrast !== 1 || saturation !== 1) filters.push(`eq=brightness=${brightness}:contrast=${contrast}:saturation=${saturation}`)
        if (filters.length) args.push("-vf", filters.join(","))
        if (extension === "gif") args.push("-an", "-loop", "0")
        else if (extension === "webm") args.push("-c:v", "libvpx-vp9", "-crf", String(crf), "-b:v", "0", "-c:a", "libopus")
        else args.push("-c:v", "libx264", "-preset", "ultrafast", "-crf", String(crf), "-pix_fmt", "yuv420p", "-c:a", "aac")
    }
    return [...args, "-threads", "1", `output.${extension}`]
}
export async function convert_media(file: Blob, extension: string, mime: string, options: Options, signal: AbortSignal): Promise<Blob> {
    const args = media_args(extension, options)
    signal.throwIfAborted()
    // Keep the worker wrapper as native ESM: its relative worker URL must remain intact.
    const module_url = "/assets/ffmpeg/wrapper/index.js"
    const { FFmpeg } = await import(/* @vite-ignore */ module_url) as typeof import("@ffmpeg/ffmpeg")
    signal.throwIfAborted()
    const engine = new FFmpeg(), stop = () => engine.terminate()
    let diagnostic = ""
    engine.on("log", ({ message }) => { diagnostic = (diagnostic + "\n" + message).slice(-2000) })
    signal.addEventListener("abort", stop, { once: true })
    try {
        await engine.load({ coreURL: "/assets/ffmpeg/core/ffmpeg-core.js", wasmURL: "/assets/ffmpeg/core/ffmpeg-core.wasm", classWorkerURL: "/assets/ffmpeg/wrapper/worker.js" })
        signal.throwIfAborted()
        await engine.writeFile("input", new Uint8Array(await file.arrayBuffer()))
        const code = await engine.exec(args, 120000)
        signal.throwIfAborted()
        if (code !== 0) throw new Error(`FFmpeg exited ${code}: ${diagnostic}`)
        const bytes = await engine.readFile(`output.${extension}`)
        if (typeof bytes === "string" || !bytes.length) throw new Error("FFmpeg produced no bytes")
        return new Blob([new Uint8Array(bytes)], { type: mime })
    } finally { signal.removeEventListener("abort", stop); engine.terminate() }
}
export const media_converters: Converter[] = media_routes.map(edge => ({ ...edge,
    fields: media_fields.filter(field => {
        if (edge.to.startsWith("audio/")) return ["media_start", "media_duration"].includes(field.key) || field.key === "media_bitrate" && !["wav", "flac"].includes(edge.extension)
        return edge.extension !== "gif" || !["media_bitrate", "media_quality"].includes(field.key)
    }),
    run: (file, options, signal) => convert_media(file, edge.extension, edge.to, options, signal),
}))
