/* The toolbar has navigation IPC only. Remote WebContentsView pages have no preload. */
import { ipcRenderer } from "electron"
window.addEventListener("DOMContentLoaded", () => {
    const address = document.querySelector<HTMLInputElement>("#address")!, status = document.querySelector<HTMLElement>("#status")!
    document.querySelector("form")!.addEventListener("submit", event => { event.preventDefault(); ipcRenderer.send("jazu-browser-command", {action:"navigate",url:address.value}) })
    for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-action]")) button.addEventListener("click",()=>ipcRenderer.send("jazu-browser-command",{action:button.dataset.action}))
    ipcRenderer.on("jazu-browser-state", (_event, state: {url:string,title:string,back:boolean,forward:boolean,message?:string}) => {
        if(document.activeElement !== address) address.value = state.url === "about:blank" ? "" : state.url
        document.querySelector<HTMLButtonElement>('[data-action="back"]')!.disabled = !state.back
        document.querySelector<HTMLButtonElement>('[data-action="forward"]')!.disabled = !state.forward
        status.textContent = state.message ?? state.title
    })
    ipcRenderer.on("jazu-browser-focus", () => { address.focus(); address.select() })
    ipcRenderer.send("jazu-browser-command",{action:"state"})
})
