variable "nodes" {
  type        = map(object({ port = number }))
  default     = {}
  description = "Personal node ids and their loopback HTTP ports. Each gets a protected outbound Cloudflare Tunnel."
  validation {
    condition     = alltrue([for id, node in var.nodes : can(regex("^[a-z0-9]([a-z0-9-]{0,54}[a-z0-9])?$", id)) && node.port >= 1 && node.port <= 65535 && floor(node.port) == node.port])
    error_message = "Nodes require DNS-label ids up to 56 characters and integer TCP ports."
  }
}

variable "access_service_token_id" {
  type        = string
  default     = null
  description = "Existing Access service-token resource id when reusing supplied client credentials."
}

variable "manage_access_service_token" {
  type        = bool
  default     = true
  description = "Keep generated service tokens managed across runs; false reuses an existing external token."
}

resource "cloudflare_zero_trust_access_service_token" "node" {
  count      = length(var.nodes) > 0 && var.manage_access_service_token ? 1 : 0
  account_id = var.account_id
  name       = "${var.worker_name}-nodes"
  duration   = "forever"
}

locals {
  node_access_id     = var.access_client_id != null ? var.access_client_id : try(cloudflare_zero_trust_access_service_token.node[0].client_id, null)
  node_access_secret = var.access_client_secret != null ? var.access_client_secret : try(cloudflare_zero_trust_access_service_token.node[0].client_secret, null)
  node_access_token  = var.manage_access_service_token ? try(cloudflare_zero_trust_access_service_token.node[0].id, null) : var.access_service_token_id
}

resource "cloudflare_zero_trust_access_policy" "node" {
  count      = length(var.nodes) > 0 ? 1 : 0
  account_id = var.account_id
  name       = "${var.worker_name}-signed-origin"
  decision   = "non_identity"
  include    = [{ service_token = { token_id = local.node_access_token } }]
  lifecycle {
    precondition {
      condition     = var.manage_access_service_token || var.access_service_token_id != null
      error_message = "Existing Access credentials require their service-token resource id; no replacement token will be created."
    }
  }
}

resource "cloudflare_zero_trust_tunnel_cloudflared" "node" {
  for_each   = var.nodes
  account_id = var.account_id
  name       = "${var.worker_name}-${each.key}"
  config_src = "cloudflare"
}

resource "cloudflare_zero_trust_tunnel_cloudflared_config" "node" {
  for_each   = var.nodes
  account_id = var.account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.node[each.key].id
  config = {
    ingress = [
      { hostname = "${each.key}-server.${var.domain}", service = "http://127.0.0.1:${each.value.port}" },
      { service = "http_status:404" },
    ]
  }
}

data "cloudflare_zero_trust_tunnel_cloudflared_token" "node" {
  for_each   = var.nodes
  account_id = var.account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.node[each.key].id
}

resource "cloudflare_zero_trust_access_application" "node" {
  for_each             = var.nodes
  account_id           = var.account_id
  name                 = "${var.worker_name}-${each.key}"
  domain               = "${each.key}-server.${var.domain}"
  type                 = "self_hosted"
  app_launcher_visible = false
  policies             = [{ id = cloudflare_zero_trust_access_policy.node[0].id, precedence = 1 }]
}

# The origin host must bypass the public wildcard Worker, or signed forwarding loops back into itself.
resource "cloudflare_workers_route" "node" {
  for_each = var.nodes
  zone_id  = var.zone_id
  pattern  = "${each.key}-server.${var.domain}/*"
}

resource "cloudflare_dns_record" "node" {
  for_each   = var.nodes
  zone_id    = var.zone_id
  name       = "${each.key}-server.${var.domain}"
  type       = "CNAME"
  content    = "${cloudflare_zero_trust_tunnel_cloudflared.node[each.key].id}.cfargotunnel.com"
  proxied    = true
  ttl        = 1
  depends_on = [cloudflare_zero_trust_access_application.node, cloudflare_zero_trust_tunnel_cloudflared_config.node, cloudflare_workers_route.node]
}

output "access_client_id" {
  value     = local.node_access_id
  sensitive = true
}
output "access_client_secret" {
  value     = local.node_access_secret
  sensitive = true
}
output "access_service_token_id" {
  value     = local.node_access_token
  sensitive = true
}
output "node_tunnel_tokens" {
  value     = { for id, token in data.cloudflare_zero_trust_tunnel_cloudflared_token.node : id => token.token }
  sensitive = true
}

output "access_token_managed" {
  value = length(var.nodes) > 0 && var.manage_access_service_token
}
