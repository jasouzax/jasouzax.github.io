/* Electron desktop; only the pinned local document may use the native host bridge. */
import { app, BrowserWindow, shell } from "electron"
import { join } from "node:path"
import { mkdirSync } from "node:fs"
import { attach_host } from "./host/ipc.ts"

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
    attach_host(window, url.origin, directory)
    window.webContents.setWindowOpenHandler(({ url: target }) => { if (/^https?:/.test(target)) void shell.openExternal(target); return { action: "deny" } })
    window.webContents.on("will-navigate", (event, target) => { if (new URL(target).origin !== url.origin) event.preventDefault() })
    window.webContents.on("will-redirect", (event, target) => { if (new URL(target).origin !== url.origin) event.preventDefault() })
    window.webContents.on("will-attach-webview", event => event.preventDefault())
    window.webContents.session.setPermissionRequestHandler((contents, permission, callback, details) => callback(contents === window.webContents && details.isMainFrame && new URL(details.requestingUrl).origin === url.origin && ["media", "clipboard-sanitized-write"].includes(permission)))
    app.on("second-instance", () => { if (window.isMinimized()) window.restore(); window.focus() })
    await window.loadURL(url.href)
    process.send?.({ type: "ready" })
}
