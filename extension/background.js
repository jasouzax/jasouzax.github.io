/* Browser-verified tab + origin own each native host. A detached lease permits reloads.
 * Closing a tab or expiry hangs up the host; nothing is written outside worker memory. */
"use strict"
const host_name = "jazu.desk.host"
const page_types = new Set(["hello", "open", "input", "resize", "close", "resume"])
const host_timeout_ms = 8000
const reload_grace_ms = 30000
const replay_limit = 512 * 1024 // base64 characters per shell, at most sixteen shells
const hosts = new Map()

async function approve(port) {
    const sender = port.sender
    if (!sender || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id)) return "only a top-level tab may use the bridge"
    const response = await fetch(chrome.runtime.getURL("allowed_origins.json"))
    const origins = await response.json()
    if (!Array.isArray(origins) || !origins.includes(sender.origin)) return `${sender.origin} is not in allowed_origins.json`
    return ""
}
function send(port, message) {
    try { port?.postMessage(message) } catch { /* A document can disconnect before its event arrives. */ }
}
function close_host(key, state) {
    clearTimeout(state.timer)
    if (hosts.get(key) === state) hosts.delete(key)
    const host = state.host
    state.host = null; state.sessions.clear()
    host?.disconnect()
}
function ready(state) {
    if (state.ready) send(state.page, { ...state.ready, sessions: [...state.sessions.keys()] })
}
function attach_host(key, state) {
    const host = chrome.runtime.connectNative(host_name)
    state.host = host
    host.onMessage.addListener(message => {
        if (state.host !== host || !message || typeof message !== "object") return
        if (message.type === "host_ready") { state.ready = message; ready(state); return }
        const session = state.sessions.get(message.id)
        if (message.type === "opened" && session) session.opened = true
        if (message.type === "output" && session && typeof message.data === "string") {
            session.output.push(message); session.size += message.data.length
            while (session.size > replay_limit && session.output.length) session.size -= session.output.shift().data.length
        }
        if (message.type === "exit" || message.type === "error" && session && !session.opened) state.sessions.delete(message.id)
        send(state.page, message)
    })
    host.onDisconnect.addListener(() => {
        if (state.host !== host) return
        state.host = null; state.sessions.clear(); clearTimeout(state.timer); hosts.delete(key)
        send(state.page, { type: "host_error", message: chrome.runtime.lastError?.message ?? "the host exited" })
    })
}
chrome.runtime.onConnect.addListener(port => {
    if (port.name !== "jazu-desk") return
    const verdict = approve(port).catch(() => "the bridge origin policy is unavailable")
    let state = null, key = "", gone = false
    port.onMessage.addListener(async message => {
        const refusal = await verdict
        if (gone) return
        if (refusal) { send(port, { type: "host_error", message: refusal }); return }
        if (!message || !page_types.has(message.type)) return
        if (message.type === "hello") {
            key = `${port.sender.tab.id}:${port.sender.origin}`
            state = hosts.get(key)
            if (!state) {
                state = { tab: port.sender.tab.id, host: null, page: port, ready: null, sessions: new Map(), timer: null }
                hosts.set(key, state)
            }
            clearTimeout(state.timer); state.page = port
            send(port, { type: "hello", extension: chrome.runtime.getManifest().version, timeout_ms: host_timeout_ms })
            if (state.host) ready(state)
            else {
                try { attach_host(key, state) }
                catch { close_host(key, state); send(port, { type: "host_error", message: "the host could not start" }) }
            }
            return
        }
        if (!state?.host || hosts.get(key) !== state || state.page !== port) return
        if (message.type === "resume") {
            const session = state.sessions.get(message.id)
            if (!session) { send(port, { type: "error", id: message.id, message: "the shell is no longer available" }); return }
            for (const output of session.output) send(port, output)
            return
        }
        if (message.type === "open") {
            if (state.sessions.has(message.id)) { send(port, { type: "error", id: message.id, message: "the shell already exists" }); return }
            if (Number.isInteger(message.id) && message.id > 0 && message.id < 2 ** 31 && state.sessions.size < 16)
                state.sessions.set(message.id, { output: [], size: 0, opened: false })
        }
        if (message.type === "close") state.sessions.delete(message.id)
        state.host.postMessage(message)
    })
    port.onDisconnect.addListener(() => {
        gone = true
        if (!state || state.page !== port) return
        state.page = null
        state.timer = setTimeout(() => close_host(key, state), reload_grace_ms)
    })
})
chrome.tabs?.onRemoved.addListener(tab => {
    for (const [key, state] of hosts) if (state.tab === tab) close_host(key, state)
})
