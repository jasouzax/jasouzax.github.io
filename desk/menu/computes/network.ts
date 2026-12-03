/** Virtual LAN configuration. It controls peer mounts and browser resource access, not host OS networking. */
export type Router = { id: string, name: string, internet: boolean, gateway: string, mask: string }
export type Client = { router: string, ip: string }
export const default_router: Router = { id: "router-1", name: "Router 1", internet: true, gateway: "192.168.1.1", mask: "255.255.255.0" }
export function ipv4(value: string): number {
    if (!/^(0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}$/.test(value)) throw new Error("Invalid IPv4 address")
    const octets = value.split(".").map(Number)
    if (octets.some(n => n > 255)) throw new Error("Invalid IPv4 address")
    return octets.reduce((n, octet) => (n * 256 + octet) >>> 0, 0)
}
export const ip_text = (value: number) => [24, 16, 8, 0].map(shift => (value >>> shift) & 255).join(".")
export function validate_router(router: Router): void {
    const gateway = ipv4(router.gateway), mask = ipv4(router.mask), inverse = (~mask) >>> 0
    if (!mask || (inverse & (inverse + 1)) !== 0 || inverse < 3) throw new Error("Use a contiguous subnet mask with client addresses")
    if ((gateway & inverse) === 0 || (gateway & inverse) === inverse) throw new Error("Gateway must be a usable host address")
}
export function valid_client(router: Router, ip: string): boolean {
    const address = ipv4(ip), gateway = ipv4(router.gateway), mask = ipv4(router.mask), host = (address & ~mask) >>> 0
    return address !== gateway && (address & mask) === (gateway & mask) && host !== 0 && host !== ((~mask) >>> 0)
}
export class Virtual_Network {
    routers: Router[] = [{ ...default_router }]
    clients: Record<string, Client> = { vfs: { router: "router-1", ip: "192.168.1.2" } }
    connect(id: string, router_id: string, ip?: string): void {
        const router = this.routers.find(r => r.id === router_id)
        if (!router) throw new Error("Choose a router")
        if (!ip) {
            const base = (ipv4(router.gateway) & ipv4(router.mask)) >>> 0
            const hosts = (~ipv4(router.mask)) >>> 0
            for (let n = 1; n < Math.min(hosts, 65536); n++) {
                const candidate = ip_text(base + n)
                if (valid_client(router, candidate) && !Object.entries(this.clients).some(([key, client]) => key !== id && client.router === router_id && client.ip === candidate)) { ip = candidate; break }
            }
        }
        if (!ip || !valid_client(router, ip)) throw new Error("IP must be a usable address in this router's subnet")
        if (Object.entries(this.clients).some(([key, client]) => key !== id && client.router === router_id && client.ip === ip)) throw new Error("IP address is already in use")
        this.clients[id] = { router: router_id, ip }
    }
    reachable(a: string, b: string): boolean {
        const x = this.clients[a], y = this.clients[b], router = this.routers.find(r => r.id === x?.router)
        return !!(x && y && router && x.router === y.router && valid_client(router, x.ip) && valid_client(router, y.ip))
    }
    internet(id: string): boolean {
        const client = this.clients[id], router = this.routers.find(r => r.id === client?.router)
        return !!(router?.internet && client && valid_client(router, client.ip))
    }
}
export const virtual_network = new Virtual_Network()
let loaded = false
export function load_network(): void {
    if (loaded) return
    loaded = true
    try {
        const saved = JSON.parse(localStorage.getItem("jazu:network") || "null")
        if (!saved || !Array.isArray(saved.routers) || saved.routers.length > 64 || !saved.routers.length) return
        for (const router of saved.routers) {
            if (typeof router.id !== "string" || typeof router.name !== "string" || typeof router.internet !== "boolean") return
            validate_router(router)
        }
        if (!saved.clients || typeof saved.clients !== "object") return
        for (const client of Object.values(saved.clients) as Client[]) {
            const router = saved.routers.find((r: Router) => r.id === client.router)
            if (!router || !valid_client(router, client.ip)) return
        }
        virtual_network.routers = saved.routers; virtual_network.clients = saved.clients
    } catch {}
}
export function save_network(): void { localStorage.setItem("jazu:network", JSON.stringify({ routers: virtual_network.routers, clients: virtual_network.clients })) }
