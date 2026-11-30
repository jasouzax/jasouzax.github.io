/* Cloudflare policy IDs are stable; policy resource scope and explicit denies matter as much as permission names. */
export type Token_Policy = { effect: string, resources: Record<string, unknown>, permission_groups: { id: string }[] }
export const write_permissions = [
    { name: "Pages Write", scope: "account", alternatives: [["8d28297797f24fb8a0c332fe0866ec89"]] },
    { name: "Workers Scripts Write", scope: "account", alternatives: [["e086da7e2179491d91ee5f35b3ca210a"]] },
    { name: "Workers R2 Storage Write", scope: "account", alternatives: [["bf7481a1826f439697cb59a20b22293e"]] },
    { name: "Workers KV Storage Write", scope: "account", alternatives: [["f7f0eda5697f475c90846e879bab8666"]] },
    { name: "D1 Write", scope: "account", alternatives: [["09b2857d1c31407795e75e3fed8617a1"]] },
    { name: "Cloudflare Tunnel Write", scope: "account", alternatives: [["c07321b023e944ff818fec44d8203567"]] },
    { name: "Access: Service Tokens Write", scope: "account", alternatives: [["a1c0fec57cf94af79479a6d827fa518c"]] },
    { name: "Access: Apps and Policies Write", scope: "account", alternatives: [["1e13c5124ca64b72b1969a67e8829049"], ["ad7a6f88896d498f98eb30592abfbbf4", "e9e3e5ccdebf43dbb1c9576fe74dfaab"]] },
    { name: "DNS Write", scope: "zone", alternatives: [["4755a26eedb94da69e1066d98aa820be"]] },
    { name: "Workers Routes Write", scope: "zone", alternatives: [["28f4b596e7d643029c524985477ae49a"]] },
] as const

function covers(resources: Record<string, unknown>, scope: string, account: string, zone: string): boolean {
    const selected = [resources[`com.cloudflare.api.account.${account}`], resources["com.cloudflare.api.account.*"]]
    if (selected.includes("*")) return true
    if (scope === "account") return false
    if (resources[`com.cloudflare.api.account.zone.${zone}`] === "*" || resources["com.cloudflare.api.account.zone.*"] === "*") return true
    return selected.some(value => {
        if (!value || typeof value !== "object") return false
        const zones = value as Record<string, unknown>
        return zones[`com.cloudflare.api.account.zone.${zone}`] === "*" || zones["com.cloudflare.api.account.zone.*"] === "*"
    })
}

export function permission_problems(value: unknown, account: string, zone: string): string[] {
    if (!Array.isArray(value)) return ["token policy details are unavailable; grant API Tokens Read (user token) or Account API Tokens Read (account token)"]
    const policies = value.filter((policy): policy is Token_Policy => Boolean(policy && ["allow", "deny"].includes(policy.effect) && policy.resources && typeof policy.resources === "object" && Array.isArray(policy.permission_groups)))
    return write_permissions.filter(permission => {
        const matching = policies.filter(policy => covers(policy.resources, permission.scope, account, zone))
        const allowed = new Set(matching.filter(policy => policy.effect === "allow").flatMap(policy => policy.permission_groups.map(group => group.id)))
        const denied = new Set(matching.filter(policy => policy.effect === "deny").flatMap(policy => policy.permission_groups.map(group => group.id)))
        return !permission.alternatives.some(ids => ids.every(id => allowed.has(id) && !denied.has(id)))
    }).map(permission => `missing ${permission.name} for the selected ${permission.scope}`)
}
