import { google_sign_in } from "./sign.ts"
/* Optional passkey settings and explicit verification; credentials never enter local/session storage. */
import { startRegistration, startAuthentication } from "@simplewebauthn/browser"
import { get_auth } from "./sign.ts"
type Key_Status = { keys: { id: string, name: string, created_at: number }[], recent: boolean, owner_locked: boolean, minimum?: number }
async function call(path: string, body?: unknown): Promise<any> {
    const auth = await get_auth()
    const response = await fetch(`/api/_/auth/passkeys${path}`, { method: body === undefined ? "GET" : "POST", credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json", "x-jazu-work": "1", "x-jazu-csrf": auth.csrf }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000) })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error?.message || data.message || "Passkey request failed")
    return data
}
export async function verify_passkey(): Promise<void> {
    const optionsJSON = await call("/verify/options", {})
    const credential = await startAuthentication({ optionsJSON })
    await call("/verify", { credential })
    await get_auth(true)
    document.dispatchEvent(new Event("jazu:auth"))
}
export async function sensitive_auth(): Promise<void> {
    const status = await call("") as Key_Status
    if (status.recent) return
    if (!status.keys.length) { open_passkeys(true); throw new Error("Sign in with Google again before deleting your account. Your account has not been deleted.") }
    await verify_passkey()
}
export function open_passkeys(force_open = false): void {
    const panel = document.querySelector<HTMLElement>("[data-passkey-panel]")
    const toggle = document.querySelector<HTMLElement>('[data-sign="passkeys"]')
    if (!panel || !toggle) return
    panel.hidden = force_open ? false : !panel.hidden
    toggle.setAttribute("aria-expanded", String(!panel.hidden))
    if (panel.hidden) return
    const account = document.querySelector<HTMLDetailsElement>("#head_account")
    if (account) account.open = true
    const labels = JSON.parse(panel.dataset.labels ?? "{}") as Record<string, string>
    const text = (name: string, value = "") => (labels[name] ?? name).replace("{name}", value)
    const list = document.createElement("ul"), content = document.createElement("li"), status = document.createElement("li")
    list.setAttribute("role", "group"); list.setAttribute("aria-label", text("passkeys"))
    panel.replaceChildren(list); list.append(content)
    status.className = "list_drop_status"; status.setAttribute("role", "status")
    const supported = typeof PublicKeyCredential !== "undefined" && window.isSecureContext
    const active = () => panel.isConnected && panel.firstElementChild === list && !panel.hidden
    const button = (label: string, action: () => Promise<void>, parent: HTMLElement = list): HTMLButtonElement => {
        const row = document.createElement("li"), node = document.createElement("button")
        row.className = "list_drop_li"; node.type = "button"
        const icon = document.createElement("span"), caption = document.createElement("span")
        icon.className = "list_drop_icon"; icon.setAttribute("aria-hidden", "true")
        icon.textContent = label === text("passkey_add") ? panel.dataset.addIcon ?? "" : label === text("passkey_verify") ? panel.dataset.verifyIcon ?? "" : panel.dataset.googleIcon ?? ""
        caption.textContent = label; node.append(icon, caption)
        node.addEventListener("click", () => {
            node.disabled = true; status.textContent = ""
            void action().catch(error => { if (active()) status.textContent = error.name === "NotAllowedError" ? text("passkey_cancelled") : error.message }).finally(() => { node.disabled = false })
        })
        row.append(node); parent.append(row); return node
    }
    const refresh = async () => {
        const auth = await get_auth(), value = await call("") as Key_Status
        if (!active() || !(await get_auth()).user || (await get_auth()).csrf !== auth.csrf) return
        content.replaceChildren()
        const keys = document.createElement("ul"); content.append(keys)
        for (const key of value.keys) {
            const row = document.createElement("li"), icon = document.createElement("span"), label = document.createElement("span"), remove = document.createElement("button")
            row.className = "list_drop_li account_passkey"
            icon.className = "list_drop_icon"; icon.setAttribute("aria-hidden", "true"); icon.textContent = panel.dataset.keyIcon ?? ""
            label.textContent = key.name
            remove.type = "button"; remove.className = "account_passkey_remove"; remove.textContent = panel.dataset.removeIcon ?? "×"; remove.setAttribute("aria-label", text("passkey_remove", key.name))
            remove.disabled = !supported
            remove.addEventListener("click", () => {
                if (!window.confirm(`${text("passkey_remove_confirm", key.name)}${value.keys.length === 1 ? ` ${text("passkey_last")}` : ""}`)) return
                remove.disabled = true
                void verify_passkey().then(() => call("/remove", { id: key.id })).then(refresh).catch(error => { if (active()) status.textContent = error.message }).finally(() => { remove.disabled = !supported })
            })
            row.append(icon, label, remove); keys.append(row)
        }
        if (!value.keys.length) { const note = document.createElement("li"); note.className = "list_drop_status"; note.textContent = text("passkey_empty"); keys.append(note) }
        if (value.owner_locked) status.textContent = text(value.keys.length < 2 ? "owner_two_passkeys" : "passkey_locked")
        if (auth.owner_claim) {
            const form = document.createElement("form"), input = document.createElement("input"), submit = document.createElement("button")
            input.type = "password"; input.autocomplete = "off"; input.maxLength = 43; input.required = true; input.setAttribute("aria-label", text("owner_code"))
            submit.type = "submit"; submit.textContent = text("owner_claim")
            form.append(input, submit); content.append(form)
            form.addEventListener("submit", event => {
                event.preventDefault(); submit.disabled = true
                const code = input.value; input.value = ""
                void fetch("/api/_/auth/owner/claim", { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "x-jazu-work": "1", "x-jazu-csrf": auth.csrf, "x-jazu-owner-code": code }, signal: AbortSignal.timeout(15000) }).then(async response => {
                    if (!response.ok) throw new Error(text("owner_code_invalid"))
                    await get_auth(true); await refresh()
                }).catch(error => { if (active()) status.textContent = error.message }).finally(() => { submit.disabled = false })
            })
        }
        verify.parentElement!.hidden = !value.keys.length
        sign_in.parentElement!.hidden = value.recent || !!value.keys.length
    }
    const add = button(text("passkey_add"), async () => {
        const value = await call("") as Key_Status
        if (!value.recent && value.keys.length) await verify_passkey()
        const optionsJSON = await call("/register/options", {})
        const credential = await startRegistration({ optionsJSON })
        await call("/register", { credential, name: "Passkey" }); await get_auth(true); await refresh()
        if (active()) status.textContent = text("passkey_added")
    })
    const verify = button(text("passkey_verify"), async () => {
        const value = await call("") as Key_Status
        await verify_passkey(); await refresh()
        if (active()) status.textContent = text("passkey_verified")
        if (value.owner_locked) location.reload()
    })
    const sign_in = button(text("passkey_google"), async () => { google_sign_in() })
    add.disabled = verify.disabled = !supported
    list.append(status)
    if (!supported) status.textContent = text("passkey_unsupported")
    void refresh().catch(error => { if (active()) status.textContent = error.message })
}
