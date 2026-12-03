/** Page extraction keeps native PDF page content, without rasterizing text or vectors. */
import type { Converter, Options } from "./graph.ts"
import { pdf_route } from "../../shared/conversions.ts"
type Library = typeof import("pdf-lib")
let library: Promise<Library> | undefined
export function load_pdf_tools(): Promise<Library> {
    return library ??= fetch("/assets/pdf-tools.json").then(async response => {
        if (!response.ok) throw new Error("PDF tools unavailable")
        const assets = await response.json()
        return import(assets.module) as Promise<Library>
    }).catch(error => { library = undefined; throw error })
}
export function page_indices(value: string, count: number): number[] {
    if (!value.trim()) return Array.from({ length: count }, (_, i) => i)
    const result: number[] = []
    for (const part of value.split(",")) {
        const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part)
        if (!match) throw new Error("Use page numbers or ranges, for example 1,3-5,2")
        const start = Number(match[1]), end = Number(match[2] ?? match[1]), step = start <= end ? 1 : -1
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < 1 || start > count || end > count) throw new Error(`Pages must be between 1 and ${count}`)
        if (result.length + Math.abs(end - start) + 1 > 10000) throw new Error("Output exceeds 10000 pages")
        for (let n = start; ; n += step) { result.push(n - 1); if (n === end) break }
    }
    return result
}
export async function merge_pdfs(files: Blob[], signal: AbortSignal): Promise<Blob> {
    const { PDFDocument } = await load_pdf_tools(), output = await PDFDocument.create()
    let count = 0
    for (const file of files) {
        signal.throwIfAborted()
        const source = await PDFDocument.load(await file.arrayBuffer())
        count += source.getPageCount()
        if (count > 10000) throw new Error("Merged PDF exceeds 10000 pages")
        for (const page of await output.copyPages(source, source.getPageIndices())) output.addPage(page)
    }
    signal.throwIfAborted()
    return new Blob([new Uint8Array(await output.save())], { type: "application/pdf" })
}
export async function transform_pdf(file: Blob, options: Options, signal: AbortSignal, tools?: Library): Promise<Blob> {
    signal.throwIfAborted()
    const { PDFDocument, degrees } = tools ?? await load_pdf_tools()
    const source = await PDFDocument.load(await file.arrayBuffer())
    signal.throwIfAborted()
    const indices = page_indices(options.pdf_pages ?? "", source.getPageCount()), output = await PDFDocument.create()
    if (!indices.length) throw new Error("PDF has no pages")
    const rotation = Number(options.pdf_rotation || 0)
    if (!Number.isFinite(rotation) || !Number.isInteger(rotation / 90)) throw new Error("PDF rotation must be a multiple of 90 degrees")
    const rotate = new Set(page_indices(options.pdf_rotate_pages ?? "", source.getPageCount()))
    const copied = await output.copyPages(source, indices)
    for (const [index, page] of copied.entries()) {
        if (rotate.has(indices[index])) page.setRotation(degrees(((page.getRotation().angle + rotation) % 360 + 360) % 360))
        output.addPage(page)
    }
    signal.throwIfAborted()
    const bytes = await output.save()
    signal.throwIfAborted()
    return new Blob([new Uint8Array(bytes)], { type: "application/pdf" })
}
export const pdf_converter: Converter = {
    ...pdf_route,
    fields: [{ key: "pdf_pages", label: "Pages in output order (blank = all; e.g. 3,1-2)", value: "" },
        { key: "pdf_rotation", label: "Rotation (clockwise degrees)", value: "0", type: "number", step: "90" },
        { key: "pdf_rotate_pages", label: "Source pages to rotate (blank = all)", value: "" }],
    run: transform_pdf,
}
