/* Isolated software PipeWire acceptance: no host audio socket or physical device is used. */
import assert from "node:assert/strict"
import { spawn, execFileSync } from "node:child_process"
import { existsSync, writeFileSync, readFileSync } from "node:fs"
import { setTimeout } from "node:timers/promises"
import { once } from "node:events"
import { Native_Audio, type Audio_Process } from "../../../src/gui/io/audio.ts"
import { native_wav_header } from "../../../shared/host/audio.ts"
assert.equal(process.env.JAZU_AUDIO_TEST_ISOLATED, "1")
assert(process.env.XDG_RUNTIME_DIR?.startsWith("/tmp/jazu-audio-"))
const children: ReturnType<typeof spawn>[] = [], recorders: Audio_Process[] = []
const audio = new Native_Audio((file, args) => { const child = spawn(file, args, { stdio: ["ignore", "pipe", "pipe"] }); recorders.push(child); return child })
const run = (file: string, args: string[]) => execFileSync(file, args, { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] })
try {
    const configuration = readFileSync("/usr/share/pipewire/pipewire.conf", "utf8"), test_config = process.env.XDG_RUNTIME_DIR + "/pipewire-test.conf"
    assert(/#[ \t]*audiotestsrc\s*=/.test(configuration), "The software source factory has a private configuration entry")
    writeFileSync(test_config, configuration.replace(/#[ \t]*audiotestsrc\s*=/, "audiotestsrc ="))
    children.push(spawn("pipewire", ["-c", test_config], { stdio: "ignore" }))
    for (let i = 0; i < 40 && !existsSync(process.env.XDG_RUNTIME_DIR + "/pipewire-0"); i++) await setTimeout(100)
    children.push(spawn("wireplumber", [], { stdio: "ignore" })); await setTimeout(1000)
    run("pw-cli", ["create-node", "adapter", "{ factory.name = support.null-audio-sink node.name = jazu_test_sink node.description = JAZU-Test media.class = Audio/Sink audio.position = [ FL FR ] object.linger = true }"])
    const created = run("pw-cli", ["create-node", "adapter", "{ factory.name = audiotestsrc node.name = jazu_test_source node.description = JAZU-Microphone media.class = Audio/Source audio.position = [ FL FR ] object.linger = true node.param.Props = { live = true frequency = 440 volume = 0.25 } }"])
    let sink: any
    for (let i = 0; i < 30 && !sink; i++) { sink = JSON.parse(run("pw-dump", [])).find((node: any) => node.info?.props?.["node.name"] === "jazu_test_sink"); if (!sink) await setTimeout(100) }
    assert(sink, "The isolated software audio sink exists")
    let microphone: any
    for (let i = 0; i < 30 && !microphone; i++) { microphone = JSON.parse(run("pw-dump", [])).find((node: any) => node.info?.props?.["node.name"] === "jazu_test_source"); if (!microphone) await setTimeout(100) }
    assert(microphone, "The isolated software microphone exists: " + created.slice(0, 500))
    run("wpctl", ["set-default", String(microphone.id)])
    run("wpctl", ["set-default", String(sink.id)]); await setTimeout(500)
    const session = await audio.start("system")
    const tone = Buffer.alloc(48000 * 2 * 2 * 2)
    for (let frame = 0; frame < 48000 * 2; frame++) { const value = Math.round(8000 * Math.sin(2 * Math.PI * 880 * frame / 48000)); tone.writeInt16LE(value, frame * 4); tone.writeInt16LE(value, frame * 4 + 2) }
    const file = process.env.XDG_RUNTIME_DIR + "/tone.wav"
    writeFileSync(file, Buffer.concat([native_wav_header(tone.length), tone]))
    const playback = spawn("pw-cat", ["--playback", "--target=jazu_test_sink", file], { stdio: "ignore" }); children.push(playback)
    let signal = false, frames = 0
    for (let attempt = 0; attempt < 30 && !signal; attempt++) {
        const chunk = await audio.read(session.id); assert.equal(chunk.error, undefined)
        const bytes = Buffer.from(chunk.data, "base64"); assert.equal(bytes.length % 4, 0); frames += bytes.length / 4
        let crossings = 0, peak = 0
        for (let i = 4; i < bytes.length; i += 4) { const sample = bytes.readInt16LE(i); peak = Math.max(peak, Math.abs(sample)); if (bytes.readInt16LE(i - 4) <= 0 && sample > 0) crossings++ }
        const frequency = crossings * 48000 / Math.max(1, bytes.length / 4)
        signal = peak > 1000 && frequency > 700 && frequency < 1000
    }
    assert(signal, "System capture contains the synthetic 880 Hz output")
    audio.stop(session.id)
    while (!(await audio.read(session.id)).ended) {}
    for (const child of recorders) if (child.exitCode === null && child.signalCode === null) await once(child, "close")
    const mic = await audio.start("microphone")
    let mic_signal = false
    for (let attempt = 0; attempt < 30 && !mic_signal; attempt++) {
        const chunk = await audio.read(mic.id); assert.equal(chunk.error, undefined)
        const bytes = Buffer.from(chunk.data, "base64"); let crossings = 0, peak = 0
        for (let i = 4; i < bytes.length; i += 4) { const sample = bytes.readInt16LE(i); peak = Math.max(peak, Math.abs(sample)); if (bytes.readInt16LE(i - 4) <= 0 && sample > 0) crossings++ }
        const frequency = crossings * 48000 / Math.max(1, bytes.length / 4)
        mic_signal = peak > 1000 && frequency > 300 && frequency < 600
    }
    assert(mic_signal, "Microphone capture contains its separate synthetic 440 Hz source")
    audio.stop(mic.id)
    while (!(await audio.read(mic.id)).ended) {}
    for (const child of recorders) if (child.exitCode === null && child.signalCode === null) await once(child, "close")
    console.log(JSON.stringify({ pipewire_system_capture: true, microphone_capture: true, separate_sources: true, frames, pcm_stereo_48000: true, recorder_stopped: true }))
} finally { audio.dispose(); for (const child of children) child.kill() }
