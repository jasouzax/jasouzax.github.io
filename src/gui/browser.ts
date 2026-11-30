/* Browser pages get their own persistent session and no native host bridge. The toolbar owns only navigation. */
import { app, BrowserWindow, WebContentsView, ipcMain, session, dialog } from "electron"
import { join } from "node:path"
import { browser_address } from "./browser/address.ts"
import { browser_text } from "./browser/text.ts"

const toolbar_html = (labels: ReturnType<typeof browser_text>) => `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'"><title>${labels.title}</title><style>
*{box-sizing:border-box}body{margin:0;background:#202329;color:#f4f5f7;font:14px system-ui}form{display:flex;gap:6px;padding:6px;height:44px}button,input{font:inherit;border:1px solid #606773;border-radius:5px;background:#30353e;color:inherit;padding:4px 10px}button:disabled{opacity:.4}input{flex:1;min-width:0}#status{height:22px;padding:0 10px;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}</style><form><button type="button" data-action="back" aria-label="${labels.back}">←</button><button type="button" data-action="forward" aria-label="${labels.forward}">→</button><button type="button" data-action="reload" aria-label="${labels.reload}">↻</button><input id="address" aria-label="${labels.address}" placeholder="${labels.placeholder}" autocomplete="off"><button type="submit">${labels.go}</button></form><div id="status" role="status"></div>`
const height = 66
let permissions_configured = false

export function open_browser(value: string, directory: string): BrowserWindow {
    const labels=browser_text(app.getLocale()), toolbar=`data:text/html;charset=utf-8,${encodeURIComponent(toolbar_html(labels))}`
    const address = browser_address(value, true), profile = session.fromPartition("persist:workspace-browser")
    if (!permissions_configured) {
        permissions_configured = true
        profile.setPermissionRequestHandler((contents, permission, callback, details) => {
            if (!["media", "notifications", "clipboard-sanitized-write"].includes(permission)) {callback(false);return}
            let origin: string
            try { origin = new URL(details.requestingUrl || contents.getURL()).origin } catch {callback(false);return}
            const label = permission === "media" ? labels.media : permission === "notifications" ? labels.notifications : labels.clipboard
            void dialog.showMessageBox({type:"question",buttons:[labels.deny,labels.allow],defaultId:0,cancelId:0,message:labels.permission(origin,label)}).then(result=>callback(!contents.isDestroyed()&&result.response===1),()=>callback(false))
        })
    }
    const window = new BrowserWindow({width:1280,height:900,title:labels.title,autoHideMenuBar:true,webPreferences:{preload:join(directory,"browser.cjs"),sandbox:true,contextIsolation:true,nodeIntegration:false}})
    const view = new WebContentsView({webPreferences:{session:profile,sandbox:true,contextIsolation:true,nodeIntegration:false}})
    window.contentView.addChildView(view)
    const resize = () => {const bounds=window.getContentBounds();view.setBounds({x:0,y:height,width:Math.max(1,bounds.width),height:Math.max(1,bounds.height-height)})}
    window.on("resize",resize);resize()
    const publish = (message?: string) => {
        if(window.isDestroyed()||view.webContents.isDestroyed())return
        const title=view.webContents.getTitle() || labels.title
        window.setTitle(`${title} — ${labels.title}`)
        window.webContents.send("jazu-browser-state",{url:view.webContents.getURL()||address,title,back:view.webContents.navigationHistory.canGoBack(),forward:view.webContents.navigationHistory.canGoForward(),...(message?{message}:{})})
    }
    const navigate = (url: string) => {try{void view.webContents.loadURL(browser_address(url,true)).catch(()=>publish(labels.failed))}catch(error){publish(labels.invalid)}}
    const receive = (event: Electron.IpcMainEvent, input: unknown) => {
        if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||event.senderFrame.url!==toolbar||!input||typeof input!=="object")return
        const request=input as {action?:string,url?:string}
        if(request.action==="navigate"&&typeof request.url==="string")navigate(request.url)
        else if(request.action==="back"&&view.webContents.navigationHistory.canGoBack())view.webContents.navigationHistory.goBack()
        else if(request.action==="forward"&&view.webContents.navigationHistory.canGoForward())view.webContents.navigationHistory.goForward()
        else if(request.action==="reload")view.webContents.reload()
        else if(request.action==="state")publish()
    }
    ipcMain.on("jazu-browser-command",receive)
    window.webContents.setWindowOpenHandler(()=>({action:"deny"}))
    window.webContents.on("will-navigate",event=>event.preventDefault())
    const shortcut=(event:Electron.Event,input:Electron.Input)=>{
        if(input.type!=="keyDown"||!(input.control||input.meta))return
        if(input.key.toLowerCase()==="n"){event.preventDefault();open_browser("about:blank",directory)}
        if(input.key.toLowerCase()==="l"){event.preventDefault();window.webContents.focus();window.webContents.send("jazu-browser-focus")}
    }
    window.webContents.on("before-input-event",shortcut);view.webContents.on("before-input-event",shortcut)
    view.webContents.on("did-navigate",()=>publish());view.webContents.on("did-navigate-in-page",()=>publish());view.webContents.on("did-stop-loading",()=>publish());view.webContents.on("page-title-updated",()=>publish())
    const guard=(event:Electron.Event,url:string)=>{try{browser_address(url,true)}catch{event.preventDefault();publish(labels.invalid)}}
    view.webContents.on("will-navigate",guard);view.webContents.on("will-redirect",guard)
    view.webContents.setWindowOpenHandler(({url})=>{try{open_browser(url,directory)}catch{}return {action:"deny"}})
    window.once("closed",()=>{ipcMain.removeListener("jazu-browser-command",receive);if(!view.webContents.isDestroyed())view.webContents.close({waitForBeforeUnload:false})})
    void window.loadURL(toolbar).then(()=>navigate(address)).catch(()=>{})
    return window
}
