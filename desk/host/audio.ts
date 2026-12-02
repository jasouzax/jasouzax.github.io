/* Recording starts only on a local user's explicit action; raw samples stay in this page until downloaded. */
import type { Desktop_Request, Native_Audio_Start, Native_Audio_Chunk } from "../../shared/host/desktop.ts"
import { native_wav_header } from "../../shared/host/audio.ts"
import { native_text } from "./text.ts"
export function native_audio_controls(request: <T>(request: Desktop_Request) => Promise<T>): { element: HTMLElement, dispose(): void } {
    const element = document.createElement("fieldset"), legend = document.createElement("legend")
    legend.textContent = native_text("audio_group"); element.append(legend)
    const label = document.createElement("label"), source = document.createElement("select")
    label.textContent = native_text("audio_source") + " "; source.setAttribute("aria-label", native_text("audio_source"))
    for (const value of ["system", "microphone"]) { const option = document.createElement("option"); option.value = value; option.textContent = native_text(`audio_${value}`); source.append(option) }
    label.append(source); element.append(label)
    const start = document.createElement("button"), stop = document.createElement("button"), status = document.createElement("p"), download = document.createElement("a")
    start.type = stop.type = "button"; start.textContent = native_text("audio_record"); stop.textContent = native_text("audio_stop"); stop.disabled = true
    status.setAttribute("role", "status"); status.textContent = native_text("audio_limit")
    download.textContent = native_text("audio_download"); download.hidden = true
    element.append(start, stop, status, download)
    let disposed = false, recording = false, stopping = false, session: Native_Audio_Start | undefined, url = ""
    const revoke = () => { if (url) URL.revokeObjectURL(url); url = ""; download.removeAttribute("href"); download.hidden = true }
    const stop_recording = () => {
        if (!recording) return
        stopping = true; stop.disabled = true; status.textContent = native_text("audio_stopping")
        void request({ op: "audio_stop", ...(session ? { id: session.id } : {}) }).catch(error => { if (!disposed) { status.textContent = error.message; stop.disabled = false } })
    }
    stop.addEventListener("click", stop_recording)
    start.addEventListener("click", () => {
        if (recording || disposed) return
        recording = true; stopping = false; session = undefined
        start.disabled = source.disabled = true; stop.disabled = false; status.textContent = native_text("audio_starting")
        void (async () => {
            const parts: Uint8Array<ArrayBuffer>[] = []; let bytes = 0, reason = ""
            try {
                const chosen = source.value === "microphone" ? "microphone" : "system"
                session = await request<Native_Audio_Start>({ op: "audio_start", source: chosen })
                if (disposed) { await request({ op: "audio_stop", id: session.id }); return }
                if (session.sample_rate !== 48000 || session.channels !== 2 || session.sample_format !== "s16le") throw new Error(native_text("audio_format_error"))
                while (!disposed) {
                    const chunk = await request<Native_Audio_Chunk>({ op: "audio_read", id: session.id })
                    if (disposed) return
                    if (chunk.id !== session.id || typeof chunk.data !== "string" || chunk.data.length > 174764 || chunk.data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(chunk.data)) throw new Error(native_text("audio_packet_error"))
                    const raw = atob(chunk.data), samples = Uint8Array.from(raw, value => value.charCodeAt(0))
                    if (samples.byteLength % 4 || bytes + samples.byteLength > 64 * 1024 * 1024) throw new Error(native_text("audio_size_error"))
                    if (samples.byteLength) { parts.push(samples); bytes += samples.byteLength }
                    if (chunk.error) reason = chunk.error
                    status.textContent = native_text(`audio_${stopping ? "stopping" : "recording"}_${chosen}`, { seconds: (bytes / 192000).toFixed(1) })
                    if (chunk.ended) break
                }
            } catch (error) { if (!disposed) reason = stopping && bytes === 0 ? native_text("audio_stopped") : error instanceof Error ? error.message : native_text("audio_failed") }
            finally {
                if (session) await request({ op: "audio_stop", id: session.id }).catch(() => {})
                recording = false; stop.disabled = true; start.disabled = source.disabled = false
                if (!disposed) {
                    if (bytes) { revoke(); url = URL.createObjectURL(new Blob([native_wav_header(bytes), ...parts], { type: "audio/wav" })); download.href = url; download.download = `${session?.source || "audio"}-recording.wav`; download.hidden = false }
                    status.textContent = reason || (bytes ? native_text("audio_recorded", { seconds: (bytes / 192000).toFixed(1) }) : native_text("audio_none"))
                }
            }
        })()
    })
    return { element, dispose: () => { disposed = true; revoke(); if (recording) void request({ op: "audio_stop", ...(session ? { id: session.id } : {}) }).catch(() => {}) } }
}
