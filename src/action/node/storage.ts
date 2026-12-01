/* Docker may unpack a complete runtime snapshot even when the exported source delta is small. */
export function container_build_mib(runtime_size?: number): number {
    if (runtime_size === undefined) return 8192
    if (!Number.isSafeInteger(runtime_size) || runtime_size <= 0) return 4096
    return Math.max(4096, Math.ceil(runtime_size / 1048576) + 1024)
}
