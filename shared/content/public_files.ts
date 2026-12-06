/** Only published /srv bytes enter the shared browser filesystem. */
export type Public_File = { path: string, size: number, sha256: string }
export type Public_Files = { directories: string[], files: Public_File[] }
export function public_path(value: unknown): value is string {
    return typeof value === "string" && value.startsWith("/srv/") && value.length < 4096
        && !/[\\\x00-\x1f\x7f]/.test(value) && value.slice(1).split("/").every(part => part !== "" && part !== "." && part !== "..")
}
export function public_files(value: unknown): Public_Files {
    const data = value as Public_Files
    if (!data || !Array.isArray(data.directories) || !Array.isArray(data.files) || data.directories.length > 10000 || data.files.length > 10000) throw new Error("Invalid public filesystem")
    const paths = new Set<string>()
    for (const path of data.directories) {
        if (!public_path(path) || paths.has(path)) throw new Error("Invalid public directory")
        paths.add(path)
    }
    for (const file of data.files) {
        if (!file || !public_path(file.path) || paths.has(file.path) || !Number.isSafeInteger(file.size) || file.size < 0 || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error("Invalid public file")
        paths.add(file.path)
    }
    const directories = new Set(data.directories)
    for (const path of paths) {
        const parent = path.slice(0, path.lastIndexOf("/"))
        if (parent !== "/srv" && !directories.has(parent)) throw new Error("Missing public parent directory")
    }
    return { directories: [...data.directories], files: data.files.map(file => ({ path: file.path, size: file.size, sha256: file.sha256 })) }
}
