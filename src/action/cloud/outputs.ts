/* Terraform output is captured privately. Only allowlisted generated entries can reach the existing private env file. */
import { persist_generated } from "./preflight.ts"
import { valid_subdomain_id } from "../../../shared/content/ids.ts"

export function persist_cloud_outputs(root: string, outputs: Record<string, { value?: unknown }>, env: NodeJS.ProcessEnv = process.env): string[] {
    const values: Record<string, string> = {}
    for (const [output, name] of [["assets_bucket", "JAZU_ASSETS_BUCKET"], ["state_bucket", "JAZU_TF_STATE_BUCKET"], ["access_client_id", "ACCESS_CLIENT_ID"], ["access_client_secret", "ACCESS_CLIENT_SECRET"], ["access_service_token_id", "ACCESS_SERVICE_TOKEN_ID"]]) {
        const value = outputs[output]?.value
        if (value === null || value === undefined) continue
        if (typeof value !== "string" || !value || /[\r\n\0]/.test(value)) throw new Error(`Invalid generated Terraform output ${output}`)
        values[name] = value
    }
    if (Boolean(values.ACCESS_CLIENT_ID) !== Boolean(values.ACCESS_CLIENT_SECRET)) throw new Error("Terraform returned an incomplete Access credential pair")
    if (values.ACCESS_CLIENT_ID && typeof outputs.access_token_managed?.value === "boolean") values.ACCESS_TOKEN_MANAGED = String(outputs.access_token_managed.value)
    const tokens = outputs.node_tunnel_tokens?.value
    if (tokens !== null && tokens !== undefined) {
        if (typeof tokens !== "object" || Array.isArray(tokens)) throw new Error("Invalid generated tunnel token map")
        for (const [id, token] of Object.entries(tokens)) {
            if (!valid_subdomain_id(id) || typeof token !== "string" || !token || /[\r\n\0]/.test(token)) throw new Error("Invalid generated tunnel token entry")
            values[`SERVER_TUNNEL_TOKEN_${id.toUpperCase().replace(/-/g, "_")}`] = token
        }
    }
    return Object.keys(values).length ? persist_generated(root, values, env) : []
}
