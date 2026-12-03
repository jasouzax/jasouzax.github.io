/* A client sees only the home authorized by their Work room. Retained handles recheck the current account. */
import { text, state, new_window } from "../index.ts"
import { open_source } from "../window/index.ts"
import { remote_directory } from "../server/fs.ts"
import { memory_directory } from "../fs/memory.ts"
import { register_compute, select_compute } from "../menu/computes.ts"
import { get_auth } from "./sign.ts"
import { work_api, type Work_Context } from "./session.ts"
import type { Fs_Request, Fs_Result } from "../../shared/protocol/wire.ts"

export async function open_client_files(context: Work_Context, room: string, signal: AbortSignal): Promise<() => void> {
    const email = context.auth.user?.email
    if (!email) throw new Error("Sign in to open client files")
    const lifetime = new AbortController()
    let mounted = false
    const path = `/api/_/work/rooms/${room}/files`
    const call = async (request: Fs_Request): Promise<{ result: Fs_Result, username: string }> => {
        if (lifetime.signal.aborted || !mounted && signal.aborted) throw new DOMException("Client files were closed", "NotAllowedError")
        const auth = await get_auth()
        if (auth.user?.email !== email) throw new DOMException("Sign in to reopen client files", "NotAllowedError")
        return work_api(path, auth.csrf, request, mounted ? lifetime.signal : AbortSignal.any([signal, lifetime.signal]))
    }
    const { username } = await call({ op: "stat", path: "/" })
    if (signal.aborted) throw new DOMException("Client files were closed", "NotAllowedError")
    const root = memory_directory("/"), home = memory_directory("home")
    home.mount(username, remote_directory({ fs: async request => (await call(request)).result }, "/"))
    root.mount("home", home)
    const id = `work:${room}:${crypto.randomUUID()}`
    const unregister = register_compute(id, text("work_client_files"), root, "filesystem")
    const close = () => { lifetime.abort(); unregister(); document.removeEventListener("jazu:auth", close); window.removeEventListener("pagehide", close) }
    document.addEventListener("jazu:auth", close, { once: true }); window.addEventListener("pagehide", close, { once: true })
    mounted = true
    await select_compute(id)
    const item = state.focused || new_window()
    if (item) await open_source(item, `file:///home/${username}/`)
    return close
}
