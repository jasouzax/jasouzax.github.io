import type { Converter, Options } from "./graph.ts"
import { convert_image } from "./image_pdf.ts"
import { image_converters, image_fields, encode_image } from "./image.ts"
import { pdf_converter } from "./pdf.ts"
import { table_converters } from "./table.ts"
import { media_converters } from "./media.ts"
import { image_pdf_routes } from "../../shared/conversions.ts"
export const converters: Converter[] = [...table_converters, pdf_converter, ...media_converters, ...image_converters, ...image_pdf_routes.map(edge => ({
    ...edge, fields: image_fields, run: async (file: Blob, options: Options, signal: AbortSignal) => convert_image(await encode_image(file, "image/jpeg", options, signal), signal, true),
}))]
