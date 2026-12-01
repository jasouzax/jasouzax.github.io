/* One OS process per authored API script and version. No HTTP port, VM sandbox or container per API. */
import { readFileSync } from "node:fs"
import { dirname } from "node:path"
import { createRequire } from "node:module"
import { Runtime_API } from "./runtime.ts"
import type { Api_Call, Api_Config } from "../../../shared/api/types.ts"
import { Api_Relay } from "./relay.ts"

const [release, source] = process.argv.slice(2)
let instance: Runtime_API | null = null
let relay: Api_Relay | undefined
const send = (message: unknown) => { if (process.connected) process.send?.(message) }
class API extends Runtime_API {
    constructor(config: Api_Config) {
        if (instance) throw new Error("One API per script process; deploy versions as separate scripts")
        super(config, dirname(source)); instance = this
    }
}
const close = () => { try { relay?.close(); instance?.close() } finally { process.exit(0) } }
process.on("disconnect", close)
process.on("SIGTERM", close)
process.on("uncaughtException", () => { send({ type: "fatal", message: "API child failed" }); process.exit(1) })
process.on("unhandledRejection", () => { send({ type: "fatal", message: "API child rejected an asynchronous task" }); process.exit(1) })
process.on("message", (value: any) => {
    if (value?.type === "activate" && instance) { instance.activate(); return }
    if (value?.type !== "call" || !instance) return
    void instance.dispatch(value.call as Api_Call).then(async result => {
        if (result.stream && process.env.JAZU_ORIGIN && process.env.ORIGIN_HMAC_SECRET) {
            relay ??= new Api_Relay(instance!.streams, call => instance!.dispatch(call), instance!.config.id, instance!.config.version, process.env.JAZU_ORIGIN, process.env.ORIGIN_HMAC_SECRET)
            try { result.stream = await relay.watch(value.call, result.stream) }
            catch { instance!.streams.drop(result.stream.id); result = { status: 503, headers: {}, body: { error: { code: "stream_unavailable", message: "Live relay unavailable" } } } }
        }
        send({ type: "result", id: value.id, result })
    }, () => send({ type: "fatal", message: "API dispatcher failed" })).catch(() => send({ type: "fatal", message: "API relay failed" }))
})
async function main(): Promise<void> {
    const Async_Function = Object.getPrototypeOf(async function () {}).constructor
    const run = new Async_Function("API", "require", "__filename", "__dirname", readFileSync(release, "utf8"))
    await run(API, createRequire(source), source, dirname(source))
    if (!instance) throw new Error("Script must construct an API")
    ;(instance as Runtime_API).seal()
    send({ type: "ready", manifest: (instance as Runtime_API).manifest() })
}
void main().catch(() => { send({ type: "fatal", message: "API script could not start" }); process.exit(1) })
