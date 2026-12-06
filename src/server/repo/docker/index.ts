/** Project-scoped OCI storage. No daemon/socket, executable input or public storage path is accepted. */
import { createHash, randomBytes } from "node:crypto"
import { createReadStream } from "node:fs"
import { mkdir, readFile, writeFile, rename, stat, open, unlink, readdir, statfs, copyFile } from "node:fs/promises"
import { join } from "node:path"
import { Readable } from "node:stream"
import { authorize, parse_basic, type Throttle } from "../git/http.ts"
import { verify_token, type Server_Config } from "../../config/repositories.ts"

const digest_pattern = /^sha256:[a-f0-9]{64}$/
const name_pattern = /^[a-z0-9]+(?:(?:\.|_|__|-+)[a-z0-9]+)*(?:\/[a-z0-9]+(?:(?:\.|_|__|-+)[a-z0-9]+)*)*$/
const tag_pattern = /^[a-zA-Z0-9_][a-zA-Z0-9._-]{0,127}$/
const upload_pattern = /^[a-f0-9]{32}$/
const types = new Set(["application/vnd.oci.image.manifest.v1+json", "application/vnd.oci.image.index.v1+json", "application/vnd.docker.distribution.manifest.v2+json", "application/vnd.docker.distribution.manifest.list.v2+json"])
const max_blob = 512 * 1024 * 1024, max_manifest = 4 * 1024 * 1024, lease_ms = 24 * 60 * 60 * 1000
const base_headers = { "docker-distribution-api-version": "registry/2.0", "x-content-type-options": "nosniff", "cache-control": "no-store" }
type Descriptor = { digest: string, size: number, mediaType: string }
type Manifest = { size: number, mediaType: string, subject?: string, artifactType?: string, annotations?: Record<string, string> }
type Index = { name: string, tags: Record<string, string>, manifests: Record<string, Manifest>, blobs: Record<string, number> }
type Upload = { user: string, created: number }
const queues = new Map<string, Promise<unknown>>()

class Registry_Error extends Error {
    code: string; status: number
    constructor(code: string, message: string, status = 400) { super(message); this.code = code; this.status = status }
}
const fail = (code: string, message: string, status = 400) => new Registry_Error(code, message, status)
function response(status = 200, body: BodyInit | null = null, headers: HeadersInit = {}): Response { return new Response(body, { status, headers: { ...base_headers, ...Object.fromEntries(new Headers(headers)) } }) }
function error(code: string, message: string, status: number): Response { return response(status, JSON.stringify({ errors: [{ code, message }] }), { "content-type": "application/json", ...(status === 401 ? { "www-authenticate": 'Basic realm="jazu registry", charset="UTF-8"' } : {}) }) }
const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex")
function repository(root: string, name: string): string { return join(root, hash(name)) }
async function serial<T>(key: string, action: () => Promise<T>): Promise<T> {
    const prior = queues.get(key) ?? Promise.resolve(), next = prior.catch(() => {}).then(action)
    queues.set(key, next)
    try { return await next } finally { if (queues.get(key) === next) queues.delete(key) }
}
async function json_file(path: string, value: unknown): Promise<void> {
    const temp = `${path}.${randomBytes(8).toString("hex")}.tmp`
    try { await writeFile(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 }); await rename(temp, path) }
    finally { await unlink(temp).catch(() => {}) }
}
async function index_at(directory: string, name: string): Promise<Index> {
    try {
        const info = await stat(join(directory, "index.json"))
        if (info.size > max_manifest) throw Error("Registry index is too large")
        const value = JSON.parse(await readFile(join(directory, "index.json"), "utf8")) as Index
        if (value.name !== name || !value.tags || !value.manifests || !value.blobs) throw Error("Invalid registry index")
        return { ...value, tags: Object.assign(Object.create(null), value.tags), manifests: Object.assign(Object.create(null), value.manifests), blobs: Object.assign(Object.create(null), value.blobs) }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; return { name, tags: Object.create(null), manifests: Object.create(null), blobs: Object.create(null) } }
}
async function persist(directory: string, index: Index): Promise<void> {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const text = JSON.stringify(index)
    if (Buffer.byteLength(text) > max_manifest) throw fail("DENIED", "Repository metadata limit reached", 413)
    await json_file(join(directory, "index.json"), index)
}
async function space(directory: string, bytes = 0): Promise<void> {
    const info = await statfs(directory)
    if (info.bavail * info.bsize < 256 * 1024 * 1024 + bytes) throw fail("DENIED", "Registry storage reserve reached", 507)
}
async function read_body(request: Request, limit: number): Promise<Buffer> {
    if (Number(request.headers.get("content-length")) > limit) throw fail("SIZE_INVALID", "Request is too large", 413)
    const chunks: Uint8Array[] = []; let size = 0
    if (request.body) for await (const chunk of Readable.fromWeb(request.body as any)) {
        size += chunk.length; if (size > limit) throw fail("SIZE_INVALID", "Request is too large", 413)
        chunks.push(chunk)
    }
    return Buffer.concat(chunks)
}
async function append(request: Request, path: string): Promise<number> {
    const file = await open(path, "r+"), original = (await file.stat()).size
    const range = request.headers.get("content-range"), match = range ? /^(\d+)-(\d+)$/.exec(range) : null
    let size = 0
    try {
        if (range && (!match || Number(match[1]) !== original || Number(match[2]) < original)) throw fail("RANGE_INVALID", "Upload range does not match its offset", 416)
        if (Number(request.headers.get("content-length")) + original > max_blob) throw fail("SIZE_INVALID", "Blob is too large", 413)
        if (request.body) for await (const chunk of Readable.fromWeb(request.body as any)) {
            size += chunk.length
            if (original + size > max_blob) throw fail("SIZE_INVALID", "Blob is too large", 413)
            await space(join(path, ".."), chunk.length)
            let offset = 0
            while (offset < chunk.length) { const written = await file.write(chunk, offset, chunk.length - offset, original + size - chunk.length + offset); if (!written.bytesWritten) throw Error("Registry write stalled"); offset += written.bytesWritten }
        }
        if (request.headers.has("content-length") && Number(request.headers.get("content-length")) !== size || match && Number(match[2]) !== original + size - 1) throw fail("SIZE_INVALID", "Chunk size does not match its headers")
        return original + size
    } catch (error) { await file.truncate(original); throw error }
    finally { await file.close() }
}
async function upload_at(directory: string, id: string, user: string): Promise<string> {
    if (!upload_pattern.test(id)) throw fail("BLOB_UPLOAD_UNKNOWN", "Unknown upload", 404)
    const path = join(directory, "uploads", id)
    try {
        const upload = JSON.parse(await readFile(path + ".json", "utf8")) as Upload
        if (upload.user !== user || Date.now() - upload.created > lease_ms) throw Error("Expired or foreign upload")
        await stat(path); return path
    } catch { throw fail("BLOB_UPLOAD_UNKNOWN", "Unknown upload", 404) }
}
async function new_upload(directory: string, user: string): Promise<string> {
    const folder = join(directory, "uploads"); await mkdir(folder, { recursive: true, mode: 0o700 }); await space(folder)
    let active = 0
    for (const name of await readdir(folder)) if (/^[a-f0-9]{32}\.json$/.test(name)) {
        const path = join(folder, name)
        const info = await stat(path)
        if (Date.now() - info.mtimeMs > lease_ms) { await unlink(path).catch(() => {}); await unlink(path.slice(0, -5)).catch(() => {}) }
        else active++
    }
    if (active >= 16) throw fail("TOOMANYREQUESTS", "Too many active uploads", 429)
    const id = randomBytes(16).toString("hex"), path = join(folder, id)
    await writeFile(path, "", { flag: "wx", mode: 0o600 }); await json_file(path + ".json", { user, created: Date.now() })
    return id
}
async function complete(directory: string, index: Index, path: string, digest: string): Promise<void> {
    if (!digest_pattern.test(digest)) throw fail("DIGEST_INVALID", "Only SHA-256 digests are supported")
    const digest_hash = createHash("sha256")
    for await (const chunk of createReadStream(path)) digest_hash.update(chunk)
    if (`sha256:${digest_hash.digest("hex")}` !== digest) throw fail("DIGEST_INVALID", "Blob digest mismatch")
    const size = (await stat(path)).size, folder = join(directory, "blobs")
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const destination = join(folder, digest.slice(7))
    // Existing bytes with the same digest remain immutable. Uploads can be retried after a metadata failure.
    try { if ((await stat(destination)).size !== size) throw Error("Stored blob size mismatch") }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
        await space(directory, size)
        const temporary = `${destination}.${randomBytes(8).toString("hex")}.tmp`
        try { await copyFile(path, temporary); await rename(temporary, destination) }
        finally { await unlink(temporary).catch(() => {}) }
    }
    index.blobs[digest] = size; await persist(directory, index)
    await unlink(path).catch(() => {}); await unlink(path + ".json").catch(() => {})
}
function descriptor(value: unknown): Descriptor {
    const item = value as Descriptor
    if (!item || !digest_pattern.test(item.digest) || !Number.isSafeInteger(item.size) || item.size < 0 || typeof item.mediaType !== "string" || item.mediaType.length > 256) throw fail("MANIFEST_INVALID", "Invalid descriptor")
    return item
}
function manifest_record(data: Buffer, content_type: string, index: Index): Manifest {
    if (!types.has(content_type)) throw fail("MANIFEST_INVALID", "Unsupported manifest media type", 415)
    let value: any
    try { value = JSON.parse(data.toString("utf8")) } catch { throw fail("MANIFEST_INVALID", "Manifest is not JSON") }
    if (!value || value.schemaVersion !== 2 || value.mediaType && value.mediaType !== content_type) throw fail("MANIFEST_INVALID", "Manifest schema or media type is invalid")
    const multi = content_type.includes("index") || content_type.includes("manifest.list")
    if (multi ? !Array.isArray(value.manifests) || value.manifests.length > 1024 : !Array.isArray(value.layers) || value.layers.length > 2048) throw fail("MANIFEST_INVALID", "Invalid manifest descriptors")
    for (const raw of multi ? value.manifests : [value.config, ...value.layers]) {
        const item = descriptor(raw), size = multi ? index.manifests[item.digest]?.size : index.blobs[item.digest]
        if (size !== item.size) throw fail("MANIFEST_BLOB_UNKNOWN", "A referenced object is missing or has the wrong size")
    }
    const subject = value.subject === undefined ? undefined : descriptor(value.subject).digest
    if (value.artifactType !== undefined && (typeof value.artifactType !== "string" || value.artifactType.length > 256)) throw fail("MANIFEST_INVALID", "Invalid artifact type")
    if (value.annotations !== undefined && (!value.annotations || typeof value.annotations !== "object" || Array.isArray(value.annotations) || Object.entries(value.annotations).some(([key, val]) => key.length > 1024 || typeof val !== "string" || val.length > 4096))) throw fail("MANIFEST_INVALID", "Invalid annotations")
    return { size: data.length, mediaType: content_type, ...(subject ? { subject } : {}), ...(value.artifactType ? { artifactType: value.artifactType } : {}), ...(value.annotations ? { annotations: value.annotations } : {}) }
}

export async function registry_response(request: Request, config: Server_Config, throttle: Throttle): Promise<Response> {
    const url = new URL(request.url), method = request.method, head = method === "HEAD", read = method === "GET" || head
    const root = join(config.state_dir, "registry")
    try {
        if (/^\/v2\/?$/.test(url.pathname)) {
            if (!read) return error("UNSUPPORTED", "Use GET or HEAD", 405)
            if (request.headers.has("authorization")) {
                const credentials = parse_basic(request.headers.get("authorization") ?? undefined)
                if (!credentials || throttle.blocked(credentials.user) || throttle.blocked("*") || !verify_token(config, credentials.user, credentials.token)) {
                    throttle.fail(credentials?.user ?? "*"); throttle.fail("*")
                    return error("UNAUTHORIZED", "Registry credentials required", 401)
                }
                throttle.clear(credentials.user)
            }
            return response(200, head ? null : "{}", { "content-type": "application/json" })
        }
        const match = /^\/v2\/(.+)\/(blobs\/uploads|blobs|manifests|tags|referrers)\/(.*)$/.exec(url.pathname)
        if (!match || !name_pattern.test(match[1]) || match[1].length > 200) return error("NAME_UNKNOWN", "Unknown repository", 404)
        const [, name, kind, reference] = match, id = name.split("/")[0]
        const decision = authorize(config, throttle, id, read && kind !== "blobs/uploads" ? "git-upload-pack" : "git-receive-pack", request.headers.get("authorization") ?? undefined)
        if (decision.status !== 200) return error(decision.status === 401 ? "UNAUTHORIZED" : "DENIED", decision.message, decision.status)
        const directory = repository(root, name)
        return await serial(directory, async () => {
            const index = await index_at(directory, name), location = `/v2/${name}`
            if (kind === "blobs/uploads") {
                if (method === "POST" && reference === "") {
                    if (url.searchParams.has("digest-algorithm") && url.searchParams.get("digest-algorithm") !== "sha256") throw fail("DIGEST_INVALID", "Only SHA-256 digests are supported")
                    const digest = url.searchParams.get("digest")
                    if (digest !== null && !digest_pattern.test(digest)) throw fail("DIGEST_INVALID", "Invalid digest")
                    if (!digest) await read_body(request, 0)
                    const upload = await new_upload(directory, decision.user), path = join(directory, "uploads", upload)
                    if (digest) { await append(request, path); await complete(directory, index, path, digest); return response(201, null, { location: `${location}/blobs/${digest}`, "docker-content-digest": digest }) }
                    return response(202, null, { location: `${location}/blobs/uploads/${upload}`, "docker-upload-uuid": upload, range: "0-0" })
                }
                const path = await upload_at(directory, reference, decision.user), offset = (await stat(path)).size
                const headers = { location: `${location}/blobs/uploads/${reference}`, "docker-upload-uuid": reference, range: `0-${Math.max(0, offset - 1)}` }
                if (read) return response(204, null, headers)
                if (method === "DELETE") { await unlink(path); await unlink(path + ".json"); return response(204) }
                if (!["PATCH", "PUT"].includes(method)) return error("UNSUPPORTED", "Unsupported upload operation", 405)
                const digest = url.searchParams.get("digest")
                if (method === "PUT" && (!digest || !digest_pattern.test(digest))) throw fail("DIGEST_INVALID", "Closing an upload requires a SHA-256 digest")
                let size: number
                try { size = await append(request, path) } catch (error) { if (error instanceof Registry_Error && error.status === 416) return response(416, JSON.stringify({ errors: [{ code: error.code, message: error.message }] }), { ...headers, "content-type": "application/json" }); throw error }
                if (method === "PATCH") return response(202, null, { ...headers, range: `0-${Math.max(0, size - 1)}` })
                await complete(directory, index, path, digest!)
                return response(201, null, { location: `${location}/blobs/${digest}`, "docker-content-digest": digest! })
            }
            if (kind === "tags" && reference === "list" && read) {
                const count = url.searchParams.get("n"), limit = count === null ? 1000 : Number(count)
                if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw fail("PAGINATION_NUMBER_INVALID", "Invalid tag page size")
                const all = Object.keys(index.tags).sort().filter(tag => tag > (url.searchParams.get("last") ?? "")), tags = all.slice(0, limit)
                const next = new URL(url); next.searchParams.set("last", tags.at(-1) ?? ""); next.searchParams.set("n", String(limit))
                return response(200, head ? null : JSON.stringify({ name, tags }), { "content-type": "application/json", ...(all.length > limit ? { link: `<${next.pathname}${next.search}>; rel="next"` } : {}) })
            }
            if (kind === "referrers" && digest_pattern.test(reference) && read) {
                const artifact = url.searchParams.get("artifactType")
                const manifests = Object.entries(index.manifests).filter(([, record]) => record.subject === reference && (!artifact || record.artifactType === artifact)).map(([digest, record]) => ({ digest, size: record.size, mediaType: record.mediaType, ...(record.artifactType ? { artifactType: record.artifactType } : {}), ...(record.annotations ? { annotations: record.annotations } : {}) }))
                return response(200, head ? null : JSON.stringify({ schemaVersion: 2, mediaType: "application/vnd.oci.image.index.v1+json", manifests }), { "content-type": "application/vnd.oci.image.index.v1+json", ...(artifact ? { "oci-filters-applied": "artifactType" } : {}) })
            }
            if (kind === "manifests" && method === "PUT") {
                if (!digest_pattern.test(reference) && !tag_pattern.test(reference)) throw fail("TAG_INVALID", "Invalid tag or digest")
                const data = await read_body(request, max_manifest), digest = `sha256:${hash(data)}`
                if (reference.startsWith("sha256:") && reference !== digest) throw fail("DIGEST_INVALID", "Manifest digest mismatch")
                const record = manifest_record(data, request.headers.get("content-type")?.split(";")[0].trim() ?? "", index)
                await mkdir(join(directory, "manifests"), { recursive: true, mode: 0o700 }); await space(directory, data.length)
                const path = join(directory, "manifests", digest.slice(7))
                const temporary = `${path}.${randomBytes(8).toString("hex")}.tmp`
                try { await writeFile(temporary, data, { flag: "wx", mode: 0o600 }); await rename(temporary, path) }
                finally { await unlink(temporary).catch(() => {}) }
                index.manifests[digest] = record
                if (!digest_pattern.test(reference)) index.tags[reference] = digest
                await persist(directory, index)
                return response(201, null, { location: `${location}/manifests/${digest}`, "docker-content-digest": digest, ...(record.subject ? { "oci-subject": record.subject } : {}) })
            }
            const digest = kind === "manifests" && Object.hasOwn(index.tags, reference) ? index.tags[reference] : reference
            const record = kind === "manifests" ? index.manifests[digest] : undefined
            const size = kind === "blobs" ? index.blobs[digest] : record?.size
            if (!["blobs", "manifests"].includes(kind) || !digest_pattern.test(digest) || size === undefined) return error(kind === "blobs" ? "BLOB_UNKNOWN" : "MANIFEST_UNKNOWN", "Unknown object", 404)
            if (method === "DELETE") {
                if (kind === "blobs") delete index.blobs[digest]
                else if (digest_pattern.test(reference)) { delete index.manifests[digest]; for (const tag of Object.keys(index.tags)) if (index.tags[tag] === digest) delete index.tags[tag] }
                else delete index.tags[reference]
                await persist(directory, index); return response(202)
            }
            if (!read) return error("UNSUPPORTED", "Unsupported registry operation", 405)
            const path = join(directory, kind, digest.slice(7)), info = await stat(path)
            if (info.size !== size) throw Error("Stored registry object has changed")
            const headers: Record<string, string> = { "content-type": record?.mediaType ?? "application/octet-stream", "docker-content-digest": digest, etag: `"${digest}"`, "accept-ranges": "bytes", "content-length": String(size), "cache-control": "private, no-cache" }
            if (request.headers.get("if-none-match") === headers.etag) return response(304, null, headers)
            let start = 0, end = size - 1
            const requested = request.headers.get("range")
            if (requested && !head) {
                const range = /^bytes=(\d*)-(\d*)$/.exec(requested)
                if (!range || !range[1] && !range[2]) return response(416, null, { "content-range": `bytes */${size}` })
                start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2])); end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
                if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return response(416, null, { "content-range": `bytes */${size}` })
                headers["content-range"] = `bytes ${start}-${end}/${size}`; headers["content-length"] = String(end - start + 1)
            }
            return response(requested && !head ? 206 : 200, head || size === 0 ? null : Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, headers)
        })
    } catch (issue) {
        return issue instanceof Registry_Error ? error(issue.code, issue.message, issue.status) : error("UNKNOWN", "Registry storage is unavailable; existing data was preserved", 503)
    }
}
