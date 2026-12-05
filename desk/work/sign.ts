/*
 * Server-backed Google identity. Provider tokens never enter browser persistent storage.
 * Short-lived Drive access lives in memory; guest keys remain local until Google sign-in saves them to Drive or encrypted client recovery storage.
 */
import { dialog_close_button } from "../site/dialog.ts"
export type Auth_State = { user: { email: string, name: string, picture?: string, role: "owner" | "client", step_up?: boolean } | null, csrf: string, google_enabled: boolean, host_login?: boolean, host_login_required?: boolean, owner_claim?: boolean }
let current: Auth_State | null = null
let pending: Promise<Auth_State> | null = null
let revision = 0
function broadcast_identity(): void {
    try { const channel = new BroadcastChannel("jazu:identity"); channel.postMessage("refresh"); channel.close() } catch {}
}

export function get_auth(refresh = false): Promise<Auth_State> {
    if (refresh) { pending = null; revision++ }
    const request_revision = revision
    return pending ??= fetch(`/api/_/session${refresh ? "?fresh=1" : ""}`, { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(10000) }).then(async response => {
        if (!response.ok) throw new Error("Sign-in service is unavailable")
        const value = await response.json() as Auth_State
        if (request_revision !== revision) return get_auth()
        current = value
        return current
    }).catch(error => { if (request_revision === revision) pending = null; throw error })
}

function paint(): void {
    const signed_in = Boolean(current?.user)
    for (const item of document.querySelectorAll<HTMLElement>("[data-auth]")) item.hidden = item.dataset.auth === "host" ? !current?.host_login || signed_in : (item.dataset.auth === "user") !== signed_in
    for (const action of ["google", "drive", "delete", "passkeys"]) {
        const button = document.querySelector<HTMLElement>(`[data-sign="${action}"]`)
        if (button?.parentElement && (current?.host_login || action === "google" && !current?.google_enabled)) button.parentElement.hidden = true
    }
    const root = document.documentElement
    const gated = root.hasAttribute("data-host-login-gate") || Boolean(!signed_in && current?.host_login && current.host_login_required && document.querySelector(".desk"))
    if (gated) {
        if (signed_in) { location.reload(); return }
        root.setAttribute("data-host-login-gate", "")
        // Also remove the outgoing desktop on logout; the next successful login loads a fresh document.
        document.getElementById("main-content")?.replaceChildren()
        open_host_login()
    }
    if (!signed_in) {
        const panel = document.querySelector<HTMLElement>("[data-passkey-panel]")
        if (panel) { panel.hidden = true; panel.replaceChildren() }
        document.querySelector('[data-sign="passkeys"]')?.setAttribute("aria-expanded", "false")
    }
    for (const name of document.querySelectorAll<HTMLElement>("[data-account-name]")) name.textContent = current?.user?.email ?? ""
    for (const image of document.querySelectorAll<HTMLImageElement>("[data-account-picture]")) {
        const fallback = image.parentElement?.querySelector<HTMLElement>("[data-account-fallback]")
        const picture = current?.user?.picture
        image.hidden = true
        if (fallback) fallback.hidden = false
        if (!picture) { image.removeAttribute("src"); continue }
        try { if (!["http:", "https:"].includes(new URL(picture, location.href).protocol)) continue } catch { continue }
        image.onload = () => { image.hidden = false; if (fallback) fallback.hidden = true }
        image.onerror = () => { image.hidden = true; if (fallback) fallback.hidden = false }
        if (image.getAttribute("src") !== picture) image.src = picture
        else if (image.complete && image.naturalWidth) image.onload(new Event("load"))
    }
}

function clear_identity(google_enabled: boolean): void {
    revision++
    current = { user: null, csrf: "", google_enabled, ...(current?.host_login ? { host_login: true, host_login_required: current.host_login_required } : {}) }
    pending = Promise.resolve(current)
    try { for (const key of Object.keys(sessionStorage)) if (key.startsWith("jazu_work_")) sessionStorage.removeItem(key) } catch {}
    paint()
    document.dispatchEvent(new Event("jazu:signed-out"))
    document.dispatchEvent(new Event("jazu:auth"))
}

export async function sign_out(): Promise<void> {
    const auth = await get_auth()
    if (auth.user) {
        const response = await fetch("/api/_/auth/logout", { method: "POST", credentials: "same-origin", headers: { "x-jazu-work": "1", "x-jazu-csrf": auth.csrf }, signal: AbortSignal.timeout(10000) })
        if (!response.ok) throw new Error("Could not sign out; please try again")
    }
    clear_identity(auth.google_enabled)
    broadcast_identity()
}

async function delete_account(): Promise<void> {
    const auth = await get_auth()
    if (!auth.user) throw new Error("Sign in before deleting your account")
    await (await import("./passkeys.ts")).sensitive_auth()
    const response = await fetch("/api/_/auth/account/delete", { method: "POST", credentials: "same-origin", headers: { "x-jazu-work": "1", "x-jazu-csrf": auth.csrf, "x-jazu-confirm-delete": "account" }, signal: AbortSignal.timeout(15000) })
    if (!response.ok) throw new Error("Could not delete the account; please try again")
    clear_identity(auth.google_enabled)
    broadcast_identity()
}

let login_window: Window | null = null
let login_timer = 0
export function google_sign_in(drive = false, filesystem = false): void {
    if (current?.host_login) throw new Error("Use the host account login")
    if (login_window && !login_window.closed) { login_window.focus(); return }
    // Open synchronously inside the click activation, before any asynchronous session lookup.
    login_window = window.open(`/api/_/auth/google/start${filesystem ? "?filesystem=1" : drive ? "?drive=1" : ""}`, "jazu-google-login", "popup,width=520,height=720")
    if (!login_window) throw new Error("Allow popups for this site to sign in with Google")
    clearInterval(login_timer)
    const until = Date.now() + 600000
    login_timer = window.setInterval(() => {
        if (!login_window || login_window.closed || Date.now() > until) {
            clearInterval(login_timer); login_window = null
            void refresh_identity().catch(() => {})
        }
    }, 500)
}
async function refresh_identity(): Promise<void> {
    await get_auth(true); paint(); document.dispatchEvent(new Event("jazu:auth"))
}

function open_host_login(): void {
    if (document.querySelector("dialog[data-host-login]")) return
    const labels = document.querySelector<HTMLElement>("[data-host-labels]")?.dataset.hostLabels
    if (!labels) return
    const text = JSON.parse(labels) as Record<string, string>
    const dialog = document.createElement("dialog"), form = document.createElement("form"), title = document.createElement("h2"), status = document.createElement("p")
    dialog.dataset.hostLogin = ""; dialog.className = "desk_save_dialog host_login_dialog"
    title.id = "host-login-title"; title.textContent = text.host_login
    dialog.setAttribute("aria-labelledby", title.id); status.setAttribute("role", "alert")
    const input = (key: string, type: string, autocomplete: string) => {
        const label = document.createElement("label"), field = document.createElement("input")
        label.textContent = text[key]; field.name = key; field.type = type; field.autocomplete = autocomplete as AutoFill
        field.required = true; field.maxLength = type === "password" ? 1024 : 256; label.append(field); form.append(label)
        return field
    }
    const header = document.createElement("div"); header.className = "desk_dialog_header"
    const locked = () => document.documentElement.hasAttribute("data-host-login-gate")
    const close = dialog_close_button(text.host_close, () => { if (!locked()) dialog.close() }); header.append(title); if (!locked()) header.append(close); form.append(header)
    dialog.addEventListener("cancel", event => { if (locked()) event.preventDefault() })
    const username = input("host_username", "text", "username"), password = input("host_password", "password", "current-password")
    const remember_label = document.createElement("label"), remember = document.createElement("input")
    remember.type = "checkbox"; remember_label.append(remember, document.createTextNode(text.host_remember))
    const submit = document.createElement("button"), actions = document.createElement("div")
    submit.type = "submit"; submit.textContent = text.host_submit; actions.className = "desk_dialog_actions"; actions.append(submit)
    dialog.addEventListener("close", () => { password.value = ""; dialog.remove() }, { once: true })
    dialog.addEventListener("click", event => { if (!locked() && event.target === dialog) { const rect = dialog.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close() } })
    form.append(remember_label, status, actions); dialog.append(form); document.body.append(dialog)
    form.addEventListener("submit", event => {
        event.preventDefault(); if (submit.disabled) return
        submit.disabled = true; status.textContent = ""
        const body = JSON.stringify({ username: username.value.replace(/@localhost$/, ""), password: password.value, remember: remember.checked })
        password.value = ""
        void fetch("/api/_/auth/host", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-jazu-work": "1" }, body, signal: AbortSignal.timeout(15000) }).then(async response => {
            if (!response.ok) throw new Error((await response.json()).error?.message ?? text.host_login_failed)
            dialog.close(); broadcast_identity(); await refresh_identity()
        }).catch(error => { if (dialog.isConnected) { status.textContent = error instanceof Error ? error.message : text.host_login_failed; password.focus() } }).finally(() => { submit.disabled = false })
    })
    dialog.showModal(); username.focus()
}

export function init_sign(): void {
    if (document.documentElement.hasAttribute("data-host-login-gate")) open_host_login()
    const completed = (data: { type?: string, error?: string }) => {
        if (data?.type !== "jazu:oauth") return
        clearInterval(login_timer); login_window = null
        void refresh_identity().catch(() => {})
        if (data.error) {
            const notice = document.createElement("p"); notice.setAttribute("role", "alert")
            notice.textContent = `Google sign-in: ${data.error}`
            document.querySelector("[data-sign=google]")?.after(notice)
        }
    }
    window.addEventListener("message", event => {
        if (event.origin === location.origin && event.source === login_window) completed(event.data)
    })
    try { const channel = new BroadcastChannel("jazu:oauth"); channel.onmessage = event => completed(event.data) } catch {}
    try { const channel = new BroadcastChannel("jazu:identity"); channel.onmessage = () => { void refresh_identity().catch(() => {}) } } catch {}
    // Retire the former unverified, browser-only profile cache.
    try { localStorage.removeItem("jazu_user"); sessionStorage.removeItem("jazu_nonce") } catch {}
    void get_auth().then(auth => {
        paint(); document.dispatchEvent(new Event("jazu:auth"))
        if (auth.user && !auth.user.picture && !auth.host_login) void fetch("/api/_/auth/profile", { method: "POST", credentials: "same-origin", headers: { "x-jazu-work": "1", "x-jazu-csrf": auth.csrf }, signal: AbortSignal.timeout(7000) }).then(async response => {
            if (!response.ok) return
            const profile = await response.json() as { picture?: string }
            if (current?.user && current.csrf === auth.csrf && profile.picture) { current.user.picture = profile.picture; paint(); document.dispatchEvent(new Event("jazu:profile")) }
        }).catch(() => {})
    }).catch(() => {})
    document.addEventListener("click", event => {
        const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-sign]")
        if (!button) return
        event.preventDefault()
        if (button.dataset.sign === "host") { document.getElementById("head_account")?.removeAttribute("open"); open_host_login(); return }
        if (button.dataset.sign === "google" || button.dataset.sign === "drive") {
            try { google_sign_in(button.dataset.sign === "drive") }
            catch (error) { const notice = document.createElement("p"); notice.setAttribute("role", "alert"); notice.textContent = (error as Error).message; button.after(notice) }
            return
        }
        button.disabled = true
        void get_auth().then(async auth => {
            if (button.dataset.sign === "out") await sign_out()
            else if (button.dataset.sign === "passkeys" && auth.user) (await import("./passkeys.ts")).open_passkeys()
            else if (button.dataset.sign === "delete") {
                if (auth.user && button.dataset.confirm && window.confirm(button.dataset.confirm)) await delete_account()
            }
        }).catch(error => {
            const status = document.createElement("p")
            status.setAttribute("role", "alert")
            status.textContent = error instanceof Error ? error.message : "Sign-in is unavailable"
            button.after(status)
        }).finally(() => { button.disabled = false })
    })
    document.addEventListener("jazu:page", paint)
    document.addEventListener("jazu:auth", paint)
}
