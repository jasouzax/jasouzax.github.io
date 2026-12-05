/* Electron desktop; only the pinned local document may use the native host bridge. */
import { app, BrowserWindow, Menu } from "electron"
import { join } from "node:path"
import { mkdirSync } from "node:fs"
import { attach_host } from "./host/ipc.ts"
import { X509Certificate } from "node:crypto"
import { open_browser } from "./browser.ts"
import { browser_text } from "./browser/text.ts"
import { host_login_required } from "../../shared/host/login.ts"

export function launch_gui(address: string, directory: string): void {
    // Electron emits ready after the ESM entry finishes; awaiting it in the entry would deadlock startup.
    void start_gui(address, directory).catch(error => { console.error(error instanceof Error ? error.message : error); app.exit(1) })
}
export async function start_gui(address: string, directory: string): Promise<void> {
    const url = new URL(address)
    if (!["http:", "https:"].includes(url.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.username || url.password) throw new Error("JAZU_APP_URL must be a localhost HTTP(S) URL")
    if (process.env.JAZU_GUI_PROFILE) { mkdirSync(process.env.JAZU_GUI_PROFILE, { recursive: true }); app.setPath("userData", process.env.JAZU_GUI_PROFILE) }
    if (!app.requestSingleInstanceLock()) { app.quit(); return }
    app.on("window-all-closed", () => app.quit())
    await app.whenReady()
    const window = new BrowserWindow({ width: 1440, height: 1000, title: "JAZU Desktop", fullscreen: process.argv.includes("--kiosk"), autoHideMenuBar: true, webPreferences: { preload: join(directory, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true } })
    const fingerprint = process.env.JAZU_TLS_FINGERPRINT
    if (fingerprint) {
        if (!/^(?:[A-F\d]{2}:){31}[A-F\d]{2}$/i.test(fingerprint) || url.protocol !== "https:") throw new Error("Invalid local TLS fingerprint")
        window.webContents.session.setCertificateVerifyProc((request, callback) => {
            if (request.hostname !== url.hostname.replace(/^\[|\]$/g, "")) { callback(-3); return }
            try { callback(new X509Certificate(request.certificate.data).fingerprint256 === fingerprint.toUpperCase() ? 0 : -2) } catch { callback(-2) }
        })
        window.webContents.on("did-finish-load", () => {
            if (new URL(window.webContents.getURL()).origin !== url.origin) return
            void window.webContents.executeJavaScript(`(() => { const details = document.createElement('details'); details.id = 'jazu-lan-certificate'; const summary = document.createElement('summary'); summary.textContent = 'LAN certificate'; const value = document.createElement('code'); value.textContent = ${JSON.stringify(fingerprint)}; details.append(summary, value); document.body.append(details); })()`)
        })
    }
    if (host_login_required(true, process.geteuid?.())) {
        const response = await window.webContents.session.fetch(`${url.origin}/api/_/session?fresh=1`, { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(5000) })
        const discovery = response.ok ? await response.json() as { host_login?: boolean, host_login_required?: boolean } : null
        if (!discovery?.host_login || !discovery.host_login_required) throw new Error("A root desktop requires the authenticated local host service")
    }
    attach_host(window, url.origin, directory)
    const labels=browser_text(app.getLocale())
    Menu.setApplicationMenu(Menu.buildFromTemplate([{label:labels.workspace,submenu:[{id:"workspace-new-browser",label:labels.new_window,accelerator:"CmdOrCtrl+N",click:()=>open_browser("about:blank",directory)},{type:"separator"},{role:"close"}]},{role:"editMenu"},{role:"viewMenu"}]))
    window.webContents.on("before-input-event",(event,input)=>{if(input.type==="keyDown"&&(input.control||input.meta)&&input.key.toLowerCase()==="n"){event.preventDefault();open_browser("about:blank",directory)}})
    window.webContents.setWindowOpenHandler(({ url: target }) => { try {open_browser(target,directory)}catch{}return { action: "deny" } })
    window.webContents.on("will-navigate", (event, target) => { if (new URL(target).origin !== url.origin) {event.preventDefault();try{open_browser(target,directory)}catch{}} })
    window.webContents.on("will-redirect", (event, target) => { if (new URL(target).origin !== url.origin) event.preventDefault() })
    window.webContents.on("will-attach-webview", event => event.preventDefault())
    window.webContents.session.setPermissionRequestHandler((contents, permission, callback, details) => callback(contents === window.webContents && details.isMainFrame && new URL(details.requestingUrl).origin === url.origin && ["media", "clipboard-sanitized-write"].includes(permission)))
    app.on("second-instance", () => {const current=window.isDestroyed()?BrowserWindow.getAllWindows()[0]:window;if(current){if(current.isMinimized())current.restore();current.focus()}})
    await window.loadURL(url.href)
    window.show();window.focus()
    process.send?.({ type: "ready", visible:window.isVisible() })
}
