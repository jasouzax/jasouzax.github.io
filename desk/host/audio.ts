/* Recording starts only on a local user's explicit action; raw samples stay in this page until downloaded. */
import type { Desktop_Request, Native_Audio_Start, Native_Audio_Chunk } from "../../shared/host/desktop.ts"
import { native_wav_header } from "../../shared/host/audio.ts"
export function native_audio_controls(request: <T>(request: Desktop_Request) => Promise<T>): { element: HTMLElement, dispose(): void } {
    const element = document.createElement("fieldset"), legend = document.createElement("legend")
    legend.textContent = "Audio recording"; element.append(legend)
    const label = document.createElement("label"), source = document.createElement("select")
    label.textContent = "Audio source "; source.setAttribute("aria-label", "Audio source")
    for (const [value, text] of [["system", "System output"], ["microphone", "Microphone"]]) { const option = document.createElement("option"); option.value = value; option.textContent = text; source.append(option) }
    label.append(source); element.append(label)
    const start = document.createElement("button"), stop = document.createElement("button"), status = document.createElement("p"), download = document.createElement("a")
    start.type = stop.type = "button"; start.textContent = "Record audio"; stop.textContent = "Stop recording"; stop.disabled = true
    status.setAttribute("role", "status"); status.textContent = "Record up to five minutes"
    download.textContent = "Download recording"; download.hidden = true
    element.append(start, stop, status, download)
    let disposed = false, recording = false, stopping = false, session: Native_Audio_Start | undefined, url = ""
    const revoke = () => { if (url) URL.revokeObjectURL(url); url = ""; download.removeAttribute("href"); download.hidden = true }
    const stop_recording = () => {
        if (!recording) return
        stopping = true; stop.disabled = true; status.textContent = "Stopping recording…"
        void request({ op: "audio_stop", ...(session ? { id: session.id } : {}) }).catch(error => { if (!disposed) { status.textContent = error.message; stop.disabled = false } })
    }
    stop.addEventListener("click", stop_recording)
    start.addEventListener("click", () => {
        if (recording || disposed) return
        recording = true; stopping = false; session = undefined
        start.disabled = source.disabled = true; stop.disabled = false; status.textContent = "Starting audio capture…"
        void (async () => {
            const parts: Uint8Array<ArrayBuffer>[] = []; let bytes = 0, reason = ""
            try {
                const chosen = source.value === "microphone" ? "microphone" : "system"
                session = await request<Native_Audio_Start>({ op: "audio_start", source: chosen })
                if (disposed) { await request({ op: "audio_stop", id: session.id }); return }
                if (session.sample_rate !== 48000 || session.channels !== 2 || session.sample_format !== "s16le") throw new Error("Unsupported native audio format")
                while (!disposed) {
                    const chunk = await request<Native_Audio_Chunk>({ op: "audio_read", id: session.id })
                    if (disposed) return
                    if (chunk.id !== session.id || typeof chunk.data !== "string" || chunk.data.length > 174764 || chunk.data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(chunk.data)) throw new Error("Invalid native audio packet")
                    const raw = atob(chunk.data), samples = Uint8Array.from(raw, value => value.charCodeAt(0))
                    if (samples.byteLength % 4 || bytes + samples.byteLength > 64 * 1024 * 1024) throw new Error("Native recording exceeded its size limit")
                    if (samples.byteLength) { parts.push(samples); bytes += samples.byteLength }
                    if (chunk.error) reason = chunk.error
                    status.textContent = `${stopping ? "Stopping" : "Recording"} ${chosen === "system" ? "system output" : "microphone"} · ${(bytes / 192000).toFixed(1)} s`
                    if (chunk.ended) break
                }
            } catch (error) { if (!disposed) reason = stopping && bytes === 0 ? "Recording stopped" : error instanceof Error ? error.message : "Recording failed" }
            finally {
                if (session) await request({ op: "audio_stop", id: session.id }).catch(() => {})
                recording = false; stop.disabled = true; start.disabled = source.disabled = false
                if (!disposed) {
                    if (bytes) { revoke(); url = URL.createObjectURL(new Blob([native_wav_header(bytes), ...parts], { type: "audio/wav" })); download.href = url; download.download = `${session?.source || "audio"}-recording.wav`; download.hidden = false }
                    status.textContent = reason || (bytes ? `Recorded ${(bytes / 192000).toFixed(1)} s` : "No audio was recorded")
                }
            }
        })()
    })
    return { element, dispose: () => { disposed = true; revoke(); if (recording) void request({ op: "audio_stop", ...(session ? { id: session.id } : {}) }).catch(() => {}) } }
}
