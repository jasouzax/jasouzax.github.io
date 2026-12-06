/** Fixed-URL catalogs must revalidate; their referenced fingerprinted files remain immutable. */
export const mutable_asset_paths: readonly string[] = [
    "/assets/wasm/manifest.json", "/assets/pdfjs.json", "/assets/plugins.json",
    "/assets/themes/manifest.json", "/assets/fs/public.json",
]
export function asset_cache_control(path: string): string {
    return mutable_asset_paths.includes(path) ? "no-cache" : "public, max-age=31536000, immutable"
}
