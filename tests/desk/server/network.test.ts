import { test } from "node:test"
import assert from "node:assert/strict"
import { Node_Network } from "../../../desk/server/network.ts"
import type { Socket_Like } from "../../../desk/server/link.ts"
import { memory_directory } from "../../../desk/fs/memory.ts"

class Socket implements Socket_Like {
    readyState = 0; binaryType = ""; sent: any[] = []
    onopen: (() => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null; onmessage: ((event: { data: unknown }) => void) | null = null
    constructor(readonly node: string) { queueMicrotask(() => { this.readyState = 1; this.onopen?.(); this.say({ t: "welcome", node, peer: node, online: true }) }) }
    say(message: unknown) { this.onmessage?.({ data: JSON.stringify(message) }) }
    send(data: string) {
        if (data === "ping") return
        const message = JSON.parse(data); this.sent.push(message)
        if (message.t !== "fs") return
        const result = message.op === "stat" ? { op: "stat", stat: { kind: "file", size: 5, mtime: 0, mode: 420, writable: true } } : message.op === "list" ? { op: "list", entries: [{ name: `file-${this.node}`, kind: "file", size: 5, mtime: 0 }] } : { op: "read", data: btoa(this.node), size: this.node.length, eof: true }
        queueMicrotask(() => this.say({ t: "fs_ok", id: message.id, result }))
    }
    close() { this.readyState = 3; this.onclose?.() }
}
test("network mounts pin requests to nodes, merge declared project roots and keep offline nodes from falling through", async () => {
    const sockets: Socket[] = []
    const network = new Node_Network({ url: `wss://example.com/api/_/server/ws?tab=${"a".repeat(32)}`, make_socket: url => { const socket = new Socket(new URL(url).searchParams.get("node")!); sockets.push(socket); return socket } }, (async input => { const id = String(input).split("/").at(-1); return Response.json({ id, mounts: { [`/srv/projects/${id}`]: `/work/${id}`, [`/home/${id}_0123456789`]: `/clients/${id}` } }) }) as typeof fetch)
    try {
        await network.update([{ id: "alpha", roles: ["repo"], online: true, mounts_revision: "a" }, { id: "beta", roles: ["repo"], online: true, mounts_revision: "b" }])
        const [first, same] = await Promise.all([network.connect("alpha"), network.connect("alpha")]); assert.equal(first, same)
        const root = network.root(memory_directory("/")), net = network.net, alpha = await net.getDirectoryHandle("alpha")
        await assert.rejects(root.getDirectoryHandle("net"), { name: "NotFoundError" })
        assert.equal(await (await (await alpha.getFileHandle("source")).getFile()).text(), "alpha")
        const projects = await (await root.getDirectoryHandle("srv")).getDirectoryHandle("projects")
        const names: string[] = []; for await (const entry of projects.values()) names.push(entry.name)
        assert.deepEqual(names, ["alpha", "beta"])
        const homes = await root.getDirectoryHandle("home"), clients: string[] = []
        for await (const entry of homes.values()) clients.push(entry.name)
        assert.deepEqual(clients, ["alpha_0123456789", "beta_0123456789"])
        const beta = await projects.getDirectoryHandle("beta")
        assert.equal(await (await (await beta.getFileHandle("file-beta")).getFile()).text(), "beta")
        assert(sockets.find(socket => socket.node === "beta")!.sent.some(message => message.path === "/work/beta/file-beta"))
        await network.update([{ id: "beta", roles: ["repo"], online: true, mounts_revision: "b" }])
        const count = sockets.find(socket => socket.node === "beta")!.sent.length
        await assert.rejects(alpha.getFileHandle("another"), { name: "NetworkError" })
        assert.equal(sockets.find(socket => socket.node === "beta")!.sent.length, count)
    } finally { network.close() }
    assert(sockets.every(socket => socket.readyState === 3))
})
