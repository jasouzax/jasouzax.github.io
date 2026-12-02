import { test } from "node:test"
import assert from "node:assert/strict"
import { detect_init, service_plan, type Service_Input } from "../../../../src/action/node/service.ts"
const input: Service_Input = { id: "home", directory: "/opt/jazu/home", executable: "/usr/local/bin/node", args: ["src/main.ts", "node", "repo"], env_file: "/opt/jazu/home/.env" }
test("init detection follows the running system rather than installed systemctl binaries", () => {
    assert.equal(detect_init(["/run/systemd/system", "/etc/runit"]), "systemd")
    assert.equal(detect_init(["/sbin/openrc-run"]), "openrc")
    assert.equal(detect_init(["/etc/runit"]), "runit")
    assert.throws(() => detect_init(["/usr/bin/systemctl"]), /No supported init/)
})
test("each supported init starts as jazu, reads dotenv through the CLI and offers reversible enable commands", () => {
    for (const init of ["systemd", "openrc", "runit"] as const) {
        const plan = service_plan(init, input), text = plan.files.map(file => file.text).join("\n")
        assert.match(text, /jazu/); assert.match(text, /--env/); assert.match(text, /\/opt\/jazu\/home\/\.env/)
        assert(!text.includes("source ")); assert(!text.includes("EnvironmentFile"))
        assert(plan.enable.length >= 2); assert(plan.disable.length > 0)
        assert(plan.files.every(file => file.path.startsWith("/etc/")))
        if (init === "systemd") { assert.match(text, /User=jazu\nGroup=jazu/); assert.match(text, /KillMode=control-group/) }
        else assert(plan.files.every(file => file.mode === 0o755))
    }
})
test("service renderers escape shell and systemd expansion and reject path traversal and control characters", () => {
    const hostile = { ...input, args: ["node", "repo", "literal ' $HOME %n ; touch /tmp/unwanted"] }
    assert.match(service_plan("systemd", hostile).files[0].text, /\$\$HOME %%n/)
    assert.match(service_plan("runit", hostile).files[0].text, /'literal '\\'' \$HOME %n ; touch \/tmp\/unwanted'/)
    for (const directory of ["relative", "/opt/../etc", "/opt/x\nUser=root"]) assert.throws(() => service_plan("systemd", { ...input, directory }), /Service paths/)
    assert.throws(() => service_plan("openrc", { ...input, args: ["node\nexec bad"] }), /control characters/)
})
