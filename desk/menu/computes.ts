import { saved_computes, save_compute, forget_compute, computer_directory, delete_computer_files, type Saved_Compute } from "./computes/store.ts"
import { get_auth } from "../work/sign.ts"
import { virtual_network, load_network, save_network, validate_router, type Router } from "./computes/network.ts"
import { account_identity } from "../fs/account.ts"
import { outlined_field } from "./outlined.ts"
import { kernel, kill } from "../kernel/process.ts"
import { drive_directory } from "../fs/drive.ts"
import { google_sign_in } from "../work/sign.ts"
/** Computers share a peer filesystem network; selection only changes the Files view. */
import { state, text } from "../index.ts"
import { filesystem_initialized, fs_root, select_filesystem, filesystem_node, load_children, redraw, dragged_entries, perform_folder_action, type fs_node, type dir_handle } from "../fs/opfs.ts"
import { memory_directory, type memory_handle } from "../fs/memory.ts"
import { connected_directory, mount_overlay, mount_path } from "./computes/mounts.ts"
import { settings_item } from "./fields.ts"
import { option_button, option_group, mount_options } from "./options.ts"

type Compute = { id: string, name: string, kind: "wasm" | "filesystem" | "server", root: fs_node, removable: boolean, saved?: Saved_Compute, connect?: () => Promise<dir_handle>, connection?: dir_handle, base_root?: memory_handle }
const computes = new Map<string, Compute>()
let restored: Promise<void> | null = null
let initialized: Promise<void> = Promise.resolve()
export function computes_initialized(): Promise<void> { return initialized }
let selected = "vfs", picked = "vfs", changed = () => {}, serial: Promise<void> = Promise.resolve()
async function restore_computes(): Promise<void> {
    for (const saved of await saved_computes()) {
        if (computes.has(saved.id)) continue
        if (saved.kind === "wasm") {
            const handle = await computer_directory(saved.id, saved.name)
            const bin = computes.get("vfs")?.root.children?.find(node => node.name === "bin")?.handle as dir_handle | undefined
            if (bin) handle.mount("bin", bin)
            computes.set(saved.id, { id: saved.id, name: saved.name, kind: "wasm", root: filesystem_node(handle), removable: true, saved })
        } else {
            const compute: Compute = { id: saved.id, name: saved.name, kind: "filesystem", root: filesystem_node(memory_directory(saved.name)), removable: true, saved, connection: saved.handle }
            compute.root = filesystem_node(filesystem_view(compute))
            if (saved.kind === "drive") compute.connect = async () => {
                if ((await get_auth()).user?.email !== saved.email) throw new Error(`Sign in as ${saved.email} to reconnect this Drive folder`)
                return drive_directory(saved.folder!)
            }
            computes.set(saved.id, compute)
        }
    }
    network()
}
export function selected_compute(): string { return selected }
export function register_compute(id: string, name: string, handle: dir_handle, kind: "server" | "filesystem" = "server"): () => void {
    const compute: Compute = { id, name, kind, root: filesystem_node(handle), removable: kind !== "server" }
    computes.set(id, compute); network(); changed()
    return () => {
        computes.delete(id); network()
        if (selected === id) void select_compute("vfs")
        changed()
    }
}
function peer_directory(handle: dir_handle): dir_handle {
    // A peer's network is not re-exported, so recursive copies cannot loop through peers.
    return { kind: "directory", name: handle.name, native_handle: handle.native_handle || handle,
        async *values() { for await (const entry of handle.values()) if (entry.name !== "net") yield entry },
        getFileHandle: (name, options) => handle.getFileHandle(name, options),
        removeEntry: (name, options) => handle.removeEntry(name, options),
        getDirectoryHandle: (name, options) => { if (name === "net") return Promise.reject(new DOMException("Peer networks are not re-exported", "NotAllowedError")); return handle.getDirectoryHandle(name, options) },
    }
}
function network(): void {
    load_network()
    for (const compute of computes.values()) if (compute.kind !== "filesystem" && !virtual_network.clients[compute.id]) {
        try { virtual_network.connect(compute.id, virtual_network.routers[0].id) } catch { /* Full subnet: keep the computer available for manual connection. */ }
    }
    for (const compute of computes.values()) {
        const handle = compute.root.handle as memory_handle | null
        if (!handle?.mount || compute.kind !== "wasm") continue
        const net = memory_directory("net")
        for (const peer of computes.values()) if (peer !== compute && peer.root.handle && virtual_network.reachable(compute.id, peer.id)) net.mount(peer.id, peer_directory(peer.root.handle as dir_handle))
        handle.mount("net", net)
        const node = compute.root.children?.find(node => node.name === "net")
        if (node) { node.handle = net; node.children = null; node.writable = true }
        else compute.root.children?.push({ name: "net", path: "/net", kind: "dir", info: "Compute network", parent: compute.root, children: null, handle: net, writable: true })
    }
}
export async function select_compute(id: string): Promise<void> {
    const entry = computes.get(id), handle = entry?.root.handle as dir_handle | undefined
    // Permission acquisition begins during the user's click, before queued I/O.
    const permission = entry?.saved?.kind === "folder" && entry.connection?.requestPermission ? entry.connection.requestPermission({ mode: "readwrite" }) : Promise.resolve("granted")
    serial = serial.catch(() => {}).then(async () => {
        const compute = computes.get(id)
        if (!compute) return
        if (await permission !== "granted") throw new Error("Folder permission is required to reconnect this filesystem")
        if (compute.connect) { compute.connection = await compute.connect(); compute.connect = undefined; network(); await sync_mounts() }
        await select_filesystem(compute.root, id === "vfs")
        selected = picked = id; try { sessionStorage.setItem("jazu:compute", id) } catch {}
        state.desk?.setAttribute("data-compute", id); changed()
    })
    return serial
}

function filesystem_view(compute: Compute): dir_handle {
    return connected_directory(compute.name, async () => {
        if (!compute.connection) throw new DOMException("Connect this filesystem first", "NotAllowedError")
        if (compute.saved?.kind === "drive") { const email = (await get_auth()).user?.email; if (!email || email !== compute.saved.email) throw new DOMException("Sign in to reconnect this Drive", "NotAllowedError") }
        return compute.connection
    })
}
const device_folders = new Map<string, dir_handle>()
export async function mount_device_folder(handle: dir_handle): Promise<void> {
    await initialized
    const computer = computes.get(selected)?.kind === "wasm" ? computes.get(selected)! : computes.get("vfs")
    if (!computer) throw new Error("No virtual computer is available")
    device_folders.set(computer.id, handle)
    await sync_mounts(); await select_compute(computer.id); changed()
}
const mounted_tops = new Map<string, Set<string>>(), originals = new Map<string, Map<string, dir_handle>>()
async function sync_mounts(): Promise<void> {
    for (const computer of computes.values()) {
        const root = computer.base_root || computer.root.handle as memory_handle | null
        if (computer.kind !== "wasm" || !root?.mount) continue
        computer.base_root = root
        const resources = [...computes.values()].filter(fs => fs.kind === "filesystem" && fs.saved?.computers?.includes(computer.id))
        const paths = resources.map(fs => [mount_path(fs.saved?.mount_point || "/mnt").slice(1), fs.root.handle as dir_handle] as const)
        const temporary = device_folders.get(computer.id)
        if (temporary) paths.push(["tmp", temporary])
        const root_mount = paths.find(([path]) => path === "")
        const tops = new Set(paths.filter(([path]) => path).map(([path]) => path.split("/")[0])), previous = mounted_tops.get(computer.id) || new Set<string>()
        const bases = originals.get(computer.id) || new Map<string, dir_handle>(); originals.set(computer.id, bases)
        for (const top of new Set([...previous, ...tops])) {
            if (!bases.has(top)) {
                try { bases.set(top, await ((root.native_handle as dir_handle | undefined) || root).getDirectoryHandle(top)) }
                catch { bases.set(top, memory_directory(top)) }
            }
            const base = bases.get(top)!
            if (!tops.has(top)) { root.mount(top, base); continue }
            const direct = paths.find(([path]) => path === top)
            const nested = new Map(paths.filter(([path]) => path.startsWith(top + "/")).map(([path, handle]) => [path.slice(top.length + 1), handle]))
            root.mount(top, direct && !nested.size ? direct[1] : mount_overlay(top, async () => direct?.[1] || base, nested))
        }
        mounted_tops.set(computer.id, tops)
        const nested_mounts = new Map(paths.filter(([path]) => path))
        computer.root.handle = root_mount ? mount_overlay("/", async () => root_mount[1], nested_mounts) : root
        computer.root.children = null
        if (selected === computer.id) { await load_children(computer.root); redraw() }
    }
}
export function init_computes_menu(desk: HTMLElement): () => void {
    const side = desk.querySelector<HTMLElement>(".desk_side"), tabs = side?.querySelector(".desk_side_tabs_ul")
    if (!side || !tabs) return () => {}
    const abort = new AbortController(), signal = abort.signal
    const tab = document.createElement("li"), toggle = document.createElement("details"), summary = document.createElement("summary"), icon = document.createElement("span")
    toggle.className = "desk_side_tabs_drop"; toggle.name = "desk_side_tab"; toggle.dataset.path = "desk:computes"
    icon.className = "desk_menu_tab_icon"; icon.textContent = state.data?.icons?.compute || ""; icon.setAttribute("aria-hidden", "true"); summary.append(icon, "Computes"); toggle.append(summary); tab.append(toggle); tabs.append(tab)
    const panel = document.createElement("div"), entries = document.createElement("div"), map = document.createElement("div")
    panel.className = "desk_side_page desk_computes_menu"; panel.dataset.path = "desk:computes"; panel.hidden = true; panel.setAttribute("role", "feed")
    map.className = "desk_map"; map.setAttribute("data-map-auto", ""); panel.append(map, entries); side.append(panel)
    if (desk.dataset.network === "true") { toggle.open = true; desk.setAttribute("data-map-initial", "") }
    const bar = document.createElement("div"), row = document.createElement("div"), notice = document.createElement("p")
    row.className = "desk_files_buttons"; notice.setAttribute("role", "status")
    const report = (error: unknown) => { notice.textContent = error instanceof Error ? error.message : String(error) }
    let renaming = "", drawing = new AbortController()
    const persist = async (compute: Compute) => { if (compute.saved) { compute.saved.name = compute.name; await save_compute(compute.saved) } else if (compute.id === "vfs") localStorage.setItem("jazu:computer-name", compute.name) }
    const next_name = (kind: string) => { let n = 1; while ([...computes.values()].some(c => c.name === `${kind} ${n}`)) n++; return `${kind} ${n}` }
    const create = option_button("Compute", "compute", () => {
        void (async () => {
            await restored
            const name = next_name("Computer"), id = crypto.randomUUID(), handle = await computer_directory(id, name, true)
            const bin = computes.get("vfs")?.root.children?.find(node => node.name === "bin")?.handle as dir_handle | undefined
            if (bin) handle.mount("bin", bin)
            const saved: Saved_Compute = { id, name, kind: "wasm", order: computes.size }
            await save_compute(saved); computes.set(id, { id, name, kind: "wasm", root: filesystem_node(handle), removable: true, saved })
            const parent_router = virtual_network.routers.find(router => `router:${router.id}` === picked)
            if (parent_router) { virtual_network.connect(id, parent_router.id); save_network() }
            renaming = id; network(); await select_compute(id)
        })().catch(report)
    })
    const filesystem = option_button("Filesystem", "disk", () => {
        void (async () => {
            const id = crypto.randomUUID(), name = next_name("Filesystem"), saved: Saved_Compute = { id, name, kind: "filesystem", order: computes.size, mount_point: "/mnt", computers: [] }
            const compute: Compute = { id, name, kind: "filesystem", root: filesystem_node(memory_directory(name)), removable: true, saved }
            compute.root = filesystem_node(filesystem_view(compute)); await save_compute(saved); computes.set(id, compute); picked = renaming = id; draw()
        })().catch(report)
    })
    const rename = option_button("Rename", "rename", () => { renaming = picked; draw() })
    const remove = option_button("Delete", "delete", () => {
        void (async () => {
            const router = virtual_network.routers.find(router => `router:${router.id}` === picked)
            if (router) {
                const fallback = virtual_network.routers.find(other => other !== router)
                if (!fallback || !confirm(`Delete ${router.name}?`)) return
                for (const [id, client] of Object.entries(virtual_network.clients)) if (client.router === router.id) virtual_network.connect(id, fallback.id)
                virtual_network.routers = virtual_network.routers.filter(other => other !== router); save_network(); picked = selected; network(); draw(); return
            }
            const compute = computes.get(picked)
            if (!compute?.removable || !confirm(`Delete ${compute.name}${compute.kind === "wasm" ? " and its saved files" : ""}?`)) return
            if (selected === compute.id) await select_compute("vfs")
            compute.connection = undefined
            if (compute.kind === "wasm") { for (const proc of kernel.table.values()) if (proc.filesystem?.scope === compute.root) kill(proc.pid, 129); await delete_computer_files(compute.id) }
            for (const fs of computes.values()) if (fs.saved?.computers?.includes(compute.id)) { fs.saved.computers = fs.saved.computers.filter(id => id !== compute.id); await persist(fs) }
            await forget_compute(compute.id); computes.delete(compute.id); delete virtual_network.clients[compute.id]; save_network(); picked = selected; network(); await sync_mounts(); draw()
        })().catch(report)
    })
    const router_button = option_button("Router", "compute", () => {
        if (virtual_network.routers.length >= 64) return report(new Error("A network supports up to 64 routers."))
        let n = 1; while (virtual_network.routers.some(router => router.name === `Router ${n}`)) n++
        const id = crypto.randomUUID(); virtual_network.routers.push({ id, name: `Router ${n}`, internet: true, gateway: `192.168.${n}.1`, mask: "255.255.255.0" })
        picked = renaming = `router:${id}`; save_network(); draw()
    })
    row.append(option_group("New", create, filesystem, router_button), option_group("Edit", rename, remove)); bar.append(row, notice)
    const release = mount_options(panel, bar)
    function rename_input(head: HTMLElement, id: string, name: string, save: (name: string) => Promise<void>): void {
        if (renaming !== id) return
        const input = document.createElement("input"); input.className = "desk_item_rename"; input.value = name; input.maxLength = 80; input.setAttribute("aria-label", "Name")
        head.querySelector(".desk_side_item_name")!.replaceChildren(input)
        let done = false
        const finish = (cancel = false) => { if (done) return; done = true; renaming = ""; const value = input.value.trim(); void (cancel || !value ? Promise.resolve() : save(value)).then(draw).catch(report) }
        input.addEventListener("click", event => event.stopPropagation()); input.addEventListener("keydown", event => { event.stopPropagation(); if (event.key === "Enter" || event.key === "Escape") { event.preventDefault(); finish(event.key === "Escape") } }, { signal: drawing.signal }); input.addEventListener("blur", () => finish(), { signal: drawing.signal })
        queueMicrotask(() => { if (input.isConnected) { input.focus(); input.select() } })
    }
    async function attach(fs: Compute, computer: Compute, grouping: "computers" | "filesystem"): Promise<void> {
        if (!fs.saved || computer.kind !== "wasm") throw new Error("Mount filesystems in a virtual computer")
        const point = mount_path(fs.saved.mount_point || "/mnt")
        if ([...computes.values()].some(other => other !== fs && other.saved?.computers?.includes(computer.id) && mount_path(other.saved.mount_point || "/mnt") === point)) throw new Error(`Another filesystem uses ${point}. Choose a different mount point first.`)
        fs.saved.computers = [...new Set([...(fs.saved.computers || []), computer.id])]; fs.saved.grouping = grouping; await persist(fs)
        if (point === "/" || point === "/tmp") device_folders.delete(computer.id)
        await sync_mounts(); draw()
    }
    function drop_target(head: HTMLElement, compute: Compute): void {
        head.draggable = true
        head.addEventListener("dragstart", event => { event.dataTransfer?.setData("application/x-jazu-compute", compute.id) }, { signal: drawing.signal })
        head.addEventListener("dragover", event => { if (dragged_entries().length || event.dataTransfer?.types.includes("application/x-jazu-compute")) event.preventDefault() }, { signal: drawing.signal })
        head.addEventListener("drop", event => {
            const moved = computes.get(event.dataTransfer?.getData("application/x-jazu-compute") || "")
            event.preventDefault(); event.stopPropagation()
            if (moved && moved !== compute) {
                if (moved.kind === "filesystem" && compute.kind === "wasm") void attach(moved, compute, "filesystem").catch(report)
                else if (compute.kind === "filesystem" && moved.kind === "wasm") void attach(compute, moved, "computers").catch(report)
                return
            }
            const sources = dragged_entries(); if (!sources.length) return
            void (async () => { const root = compute.root; if (root.children === null) await load_children(root); const target = root.children?.find(node => node.name === "tmp") || root; await perform_folder_action("copy", target, sources); await perform_folder_action("paste", target); notice.textContent = "Copied to " + compute.name })().catch(report)
        }, { signal: drawing.signal })
    }
    function filesystem_body(compute: Compute, body: HTMLElement): void {
        const saved = compute.saved!, mount = document.createElement("input"), connections = document.createElement("div")
        mount.value = saved.mount_point || "/mnt"; mount.setAttribute("aria-label", "Mount point")
        const mount_field = outlined_field("Mount point", mount), home = option_button(text("mount_home"), "home")
        home.className = "desk_mount_home"; home.setAttribute("aria-label", text("mount_home")); home.querySelector("span:last-child")?.remove()
        const home_state = () => home.setAttribute("aria-pressed", String(mount.value === account_identity().home))
        home_state(); mount_field.querySelector(".desk_outlined_control")!.append(home); body.append(mount_field, connections)
        const apply_mount = async () => {
            const point = mount_path(mount.value)
            if ([...computes.values()].some(other => other !== compute && other.saved?.computers?.some(id => saved.computers?.includes(id)) && (other.saved.mount_point || "/mnt") === point)) throw new Error("This mount point is already in use")
            saved.mount_point = mount.value = point; home_state(); await persist(compute)
            if (point === "/" || point === "/tmp") for (const id of saved.computers || []) device_folders.delete(id)
            await sync_mounts()
        }
        mount.addEventListener("input", home_state, { signal: drawing.signal })
        mount.addEventListener("change", () => { void apply_mount().catch(report) }, { signal: drawing.signal })
        mount.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); mount.blur() } }, { signal: drawing.signal })
        home.addEventListener("click", () => { mount.value = account_identity().home; home_state(); void apply_mount().catch(report) }, { signal: drawing.signal })
        const connect = async (handle: dir_handle, folder?: string) => {
            if (signal.aborted) return
            const email = folder ? (await get_auth()).user?.email : undefined
            if (folder && !email) throw new Error("Sign in to connect Google Drive")
            compute.connection = handle; saved.kind = folder ? "drive" : "folder"; saved.handle = folder ? undefined : handle.native_handle || handle; saved.folder = folder; saved.email = email; compute.connect = undefined
            await persist(compute); await sync_mounts(); draw()
        }
        connections.className = "compute_connection"
        if (compute.connection) {
            const status = document.createElement("span"); status.textContent = `Connected · ${compute.connection.name}`
            connections.append(status, option_button("Disconnect", "delete", () => { void (async () => { compute.connection = undefined; saved.kind = "filesystem"; delete saved.handle; delete saved.folder; delete saved.email; await persist(compute); await sync_mounts(); draw() })().catch(report) }))
        } else {
            connections.append(option_button("Connect to folder", "folder_new", () => {
                const picker = (window as unknown as { showDirectoryPicker?: (options: { mode: string }) => Promise<dir_handle> }).showDirectoryPicker
                if (!picker) return report(new Error("Shared folders are unavailable in this browser"))
                void picker.call(window, { mode: "readwrite" }).then(handle => connect(handle)).catch(error => { if (error.name !== "AbortError") report(error) })
            }))
            const drive = document.createElement("details"), title = document.createElement("summary"), url = document.createElement("input"), button = document.createElement("button")
            title.textContent = "Connect Google Drive"; url.setAttribute("aria-label", "Google Drive folder URL or ID"); url.placeholder = "Folder URL or ID"; button.type = "button"; button.textContent = "Connect Drive"
            drive.append(title, url, button); connections.append(drive)
            button.addEventListener("click", () => { const id = /\/folders\/([a-zA-Z0-9_-]+)/.exec(url.value)?.[1] || url.value.trim(); void drive_directory(id).then(handle => connect(handle, id)).catch(error => { if (error.message === "drive_consent_required") { google_sign_in(true, true); report(new Error("Allow Drive access, then connect again")) } else report(error) }) }, { signal: drawing.signal })
        }
        for (const id of saved.computers || []) {
            const row = document.createElement("div"), label = document.createElement("span"); row.className = "compute_connection"; label.textContent = `Mounted in ${computes.get(id)?.name || id}`
            row.append(label, option_button("Unmount", "delete", () => { saved.computers = saved.computers!.filter(member => member !== id); void persist(compute).then(sync_mounts).then(draw).catch(report) })); body.append(row)
        }
    }
    function compute_entry(compute: Compute, seen = new Set<string>()): HTMLElement {
        const item = settings_item(compute.name, compute.kind === "filesystem" ? "disk" : "compute", picked === compute.id || renaming === compute.id), head = item.article.querySelector<HTMLElement>("summary")!
        item.article.dataset.computeId = compute.id; head.toggleAttribute("data-selected", picked === compute.id); head.toggleAttribute("data-active", selected === compute.id)
        rename_input(head, compute.id, compute.name, async name => { compute.name = name; await persist(compute) }); drop_target(head, compute)
        head.addEventListener("click", event => { if ((event.target as Element).closest("input")) return; event.preventDefault(); picked = compute.id; draw(); if (compute.kind !== "filesystem" || compute.connection || compute.connect) void select_compute(compute.id).catch(report) }, { signal: drawing.signal })
        if (compute.kind === "filesystem" && compute.saved) filesystem_body(compute, item.body)
        else if (compute.kind === "filesystem") { const info = document.createElement("p"); info.textContent = "Connected filesystem"; item.body.append(info) }
        else {
            const client = virtual_network.clients[compute.id], info = document.createElement("p"); info.className = "desk_side_item_info"; info.textContent = client?.ip || "Disconnected"; item.body.append(info)
            const form = document.createElement("form"), ip = document.createElement("input")
            ip.setAttribute("aria-label", "IP address"); ip.value = client?.ip || ""; form.append(outlined_field("IP address", ip)); item.body.append(form)
            form.addEventListener("submit", event => { event.preventDefault(); ip.blur() }, { signal: drawing.signal })
            ip.addEventListener("change", () => { try { virtual_network.connect(compute.id, client?.router || virtual_network.routers[0].id, ip.value || undefined); save_network(); network(); draw() } catch (error) { ip.setAttribute("aria-invalid", "true"); report(error) } }, { signal: drawing.signal })
            for (const fs of computes.values()) if (!seen.has(fs.id) && fs.saved?.grouping !== "computers" && fs.saved?.computers?.includes(compute.id)) { const li = document.createElement("li"); li.append(compute_entry(fs, new Set([...seen, compute.id]))); item.children.append(li); item.article.querySelector("details")!.open = true }
        }
        return item.article
    }
    function draw(): void {
        if (signal.aborted) return
        drawing.abort(); drawing = new AbortController()
        const selected_router = virtual_network.routers.find(router => `router:${router.id}` === picked)
        remove.disabled = selected_router ? virtual_network.routers.length < 2 : !computes.get(picked)?.removable
        rename.disabled = !selected_router && !computes.has(picked)
        const grouped = new Set([...computes.values()].filter(fs => fs.saved?.grouping === "computers").flatMap(fs => fs.saved?.computers || []))
        const nodes = virtual_network.routers.map(router => {
            const id = `router:${router.id}`, item = settings_item(router.name, "compute", true), head = item.article.querySelector<HTMLElement>("summary")!
            item.article.dataset.routerId = router.id; head.toggleAttribute("data-selected", picked === id)
            head.addEventListener("dragover", event => { if (event.dataTransfer?.types.includes("application/x-jazu-compute")) event.preventDefault() }, { signal: drawing.signal })
            head.addEventListener("drop", event => { const compute = computes.get(event.dataTransfer?.getData("application/x-jazu-compute") || ""); if (!compute || compute.kind === "filesystem") return; event.preventDefault(); event.stopPropagation(); try { virtual_network.connect(compute.id, router.id); save_network(); network(); draw() } catch (error) { report(error) } }, { signal: drawing.signal })
            rename_input(head, id, router.name, async name => { router.name = name; save_network() })
            head.addEventListener("click", event => { if ((event.target as Element).closest("input")) return; event.preventDefault(); picked = picked === id ? selected : id; draw() }, { signal: drawing.signal })
            const info = document.createElement("p"); info.className = "desk_side_item_info"; info.textContent = `Internet: ${router.internet ? "enabled" : "disabled"} · Gateway: ${router.gateway} · Subnet mask: ${router.mask}`
            item.body.append(info)
            if (picked === id) {
                const form = document.createElement("form"), values = new Map<string, HTMLInputElement>()
                for (const [key, caption] of [["internet", "Internet"], ["gateway", "Gateway"], ["mask", "Subnet mask"]]) { const label = document.createElement("label"), input = document.createElement("input"); label.textContent = caption; input.setAttribute("aria-label", caption); input.type = key === "internet" ? "checkbox" : "text"; if (key === "internet") input.checked = router.internet; else input.value = String(router[key as keyof Router]); label.append(input); label.className = "compute_toggle"; form.append(key === "internet" ? label : outlined_field(caption, input)); values.set(key, input) }
                item.body.append(form)
                form.addEventListener("submit", event => { event.preventDefault(); (document.activeElement as HTMLElement)?.blur() }, { signal: drawing.signal })
                form.addEventListener("change", () => { const previous = { ...router }, clients = structuredClone(virtual_network.clients); try { const update: Router = { ...router, internet: values.get("internet")!.checked, gateway: values.get("gateway")!.value, mask: values.get("mask")!.value }; validate_router(update); Object.assign(router, update); for (const [id, client] of Object.entries(clients)) if (client.router === router.id) virtual_network.connect(id, router.id); save_network(); network(); draw() } catch (error) { Object.assign(router, previous); virtual_network.clients = clients; report(error) } }, { signal: drawing.signal })
            }
            for (const compute of computes.values()) if (compute.kind !== "filesystem" && !grouped.has(compute.id) && virtual_network.clients[compute.id]?.router === router.id) { const li = document.createElement("li"); li.append(compute_entry(compute)); item.children.append(li) }
            return item.article
        })
        for (const fs of computes.values()) if (fs.kind === "filesystem" && (fs.saved?.grouping === "computers" || !fs.saved?.computers?.length)) {
            const item = compute_entry(fs)
            if (fs.saved?.grouping === "computers") { const list = item.querySelector<HTMLElement>(":scope > details > .desk_side_item_sub")!; for (const id of fs.saved.computers || []) { const compute = computes.get(id); if (compute) { const li = document.createElement("li"); li.append(compute_entry(compute)); list.append(li) } }; item.querySelector("details")!.open = true }
            nodes.push(item)
        }
        for (const compute of computes.values()) if (compute.kind !== "filesystem" && !grouped.has(compute.id) && !virtual_network.clients[compute.id]) nodes.push(compute_entry(compute))
        entries.replaceChildren(...nodes)
    }
    changed = draw; create.disabled = filesystem.disabled = true
    panel.addEventListener("jazu:map-connect", event => {
        const { from, to } = (event as CustomEvent<{ from: string, to: string }>).detail
        const router = virtual_network.routers.find(router => from === `entry:${router.id}`)
        const source = computes.get(from.replace(/^entry:/, "")), target = computes.get(to.replace(/^entry:/, ""))
        if (router && target && target.kind !== "filesystem") { try { virtual_network.connect(target.id, router.id); save_network(); network(); draw() } catch (error) { report(error) }; return }
        if (source?.kind === "filesystem" && target?.kind === "wasm") void attach(source, target, "filesystem").catch(report)
        else if (source?.kind === "wasm" && target?.kind === "filesystem") void attach(target, source, "computers").catch(report)
        else report(new Error("Connect a router to a computer, or a filesystem to a computer"))
    }, { signal })
    initialized = filesystem_initialized().then(async () => {
        if (signal.aborted) return
        if (!computes.has("vfs")) { const root = fs_root(); let name = text("shared_computer"); try { const stored = localStorage.getItem("jazu:computer-name"); if (stored && stored !== "Computer 1") name = stored } catch {}; if (root) computes.set("vfs", { id: "vfs", name, kind: "wasm", root, removable: false }) }
        restored ??= restore_computes().catch(error => { restored = null; throw error }); await restored
        if (signal.aborted) return
        let previous = selected; try { previous = sessionStorage.getItem("jazu:compute") || previous } catch {}
        const compute = computes.get(previous), permission = compute?.saved?.kind === "folder" && compute.connection?.queryPermission ? await compute.connection.queryPermission({ mode: "readwrite" }) : "granted"
        if (compute && !compute.connect && permission === "granted" && fs_root() !== compute.root) await select_compute(previous)
        network(); await sync_mounts(); desk.dataset.compute = selected; redraw(); draw(); create.disabled = filesystem.disabled = false
    }).catch(report)
    return () => { abort.abort(); drawing.abort(); changed = () => {}; release(); panel.remove(); tab.remove() }
}
