/* A standard PCM WAV envelope for the native capture format, bounded to the desktop recording budget. */
export function native_wav_header(bytes: number): Uint8Array<ArrayBuffer> {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > 64 * 1024 * 1024 || bytes % 4 !== 0) throw new Error("Invalid native PCM size")
    const buffer = new ArrayBuffer(44), view = new DataView(buffer)
    const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)) }
    text(0, "RIFF"); view.setUint32(4, bytes + 36, true); text(8, "WAVE"); text(12, "fmt ")
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true)
    view.setUint32(24, 48000, true); view.setUint32(28, 192000, true); view.setUint16(32, 4, true); view.setUint16(34, 16, true)
    text(36, "data"); view.setUint32(40, bytes, true)
    return new Uint8Array(buffer)
}
