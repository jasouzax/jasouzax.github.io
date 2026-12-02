/* Optional SSH accelerators are not portable between standalone Node and packaged Electron. */
import { createRequire, registerHooks } from "node:module"

const hooks = registerHooks({
    resolve(specifier, context, next) {
        if (context.parentURL?.includes("/node_modules/ssh2/") && (specifier === "cpu-features" || specifier.endsWith("/sshcrypto.node"))) {
            throw Object.assign(new Error("Use the portable SSH implementation"), { code: "MODULE_NOT_FOUND" })
        }
        return next(specifier, context)
    },
})
let client: typeof import("ssh2")
try { client = createRequire(import.meta.url)("ssh2") }
finally { hooks.deregister() }
export default client
