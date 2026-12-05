/* Capture shutdown before startup and release both signal handlers after every run. */
export function node_lifetime() {
    let stopping = false, resolve!: () => void
    const stopped = new Promise<void>(done => { resolve = done })
    const stop = () => { stopping = true; resolve() }
    process.once("SIGINT", stop)
    process.once("SIGTERM", stop)
    return {
        stopped,
        get stopping() { return stopping },
        close() { process.removeListener("SIGINT", stop); process.removeListener("SIGTERM", stop) },
    }
}
