/* RunAsNode keeps Node's argv layout. yargs otherwise mistakes a packaged Electron executable for a GUI app. */
if (process.versions.electron && process.env.ELECTRON_RUN_AS_NODE === "1") {
    process.defaultApp = true
    // execSync forwards even empty stderr buffers. The packaged Linux pipe rejects those with EFAULT.
    const write = process.stderr.write
    process.stderr.write = function (chunk, ...args) {
        if (Buffer.isBuffer(chunk) && chunk.length === 0) {
            const callback = args.find(value => typeof value === "function")
            if (callback) process.nextTick(callback)
            return true
        }
        return write.call(this, chunk, ...args)
    }
}
