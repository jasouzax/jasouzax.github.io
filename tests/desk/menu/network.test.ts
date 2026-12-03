import { test } from "node:test"
import assert from "node:assert/strict"
import { Virtual_Network, validate_router, ipv4, default_router } from "../../../desk/menu/computes/network.ts"
test("virtual LAN allocates unique usable addresses and isolates routers", () => {
    const network = new Virtual_Network()
    network.connect("second", "router-1")
    assert.equal(network.clients.second.ip, "192.168.1.3")
    assert.equal(network.reachable("vfs", "second"), true)
    assert.throws(() => network.connect("third", "router-1", "192.168.1.3"))
    assert.throws(() => network.connect("third", "router-1", "192.168.1.255"))
    assert.throws(() => network.connect("third", "router-1", "192.168.2.4"))
    network.routers.push({ ...default_router, id: "other", gateway: "10.0.0.1" })
    network.connect("second", "other")
    assert.equal(network.reachable("vfs", "second"), false)
    assert.equal(network.internet("vfs"), true)
    network.routers[0].internet = false
    assert.equal(network.internet("vfs"), false)
    for (const ip of ["256.1.1.1", "1.1.1", "01.1.1.1", "-1.1.1.1"]) assert.throws(() => ipv4(ip))
    assert.throws(() => validate_router({ ...default_router, mask: "255.0.255.0" }))
    assert.throws(() => validate_router({ ...default_router, gateway: "192.168.1.0" }))
})
