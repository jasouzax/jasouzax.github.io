mock_provider "cloudflare" {
  mock_resource "cloudflare_pages_project" {
    defaults = { subdomain = "allocated-bootstrap.pages.dev" }
  }
  mock_resource "cloudflare_zero_trust_access_service_token" {
    defaults = { id = "service-token-id", client_id = "synthetic-client-id", client_secret = "synthetic-client-secret" }
  }
  mock_data "cloudflare_zero_trust_tunnel_cloudflared_token" {
    defaults = { token = "synthetic-tunnel-token" }
  }
}
mock_provider "aws" {}

variables {
  account_id           = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  zone_id              = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  domain               = "staging.example.com"
  worker_name          = "bootstrap-staging"
  pages_project        = "bootstrap-staging"
  production_branch    = "staging"
  worker_bundle        = "tests/fixtures/worker.js"
  r2_access_key_id     = "synthetic"
  r2_secret_access_key = "synthetic"
  migrations_enabled   = false
  nodes                = { home = { port = 8788 }, api = { port = 8790 } }
}

run "clean_account_node_origins" {
  command = apply
  assert {
    condition     = length(cloudflare_zero_trust_tunnel_cloudflared.node) == 2 && length(cloudflare_zero_trust_access_application.node) == 2
    error_message = "Each configured node needs a separate tunnel and Access application."
  }
  assert {
    condition     = cloudflare_zero_trust_access_policy.node[0].decision == "non_identity" && one(cloudflare_zero_trust_access_policy.node[0].include).service_token.token_id == cloudflare_zero_trust_access_service_token.node[0].id
    error_message = "Origin Access accepts only the provisioned service token."
  }
  assert {
    condition     = cloudflare_zero_trust_tunnel_cloudflared_config.node["api"].config.ingress[0].service == "http://127.0.0.1:8790" && cloudflare_zero_trust_tunnel_cloudflared_config.node["api"].config.ingress[1].service == "http_status:404"
    error_message = "Tunnel traffic must reach the selected loopback port with a fail-closed final rule."
  }
  assert {
    condition     = alltrue([for id, route in cloudflare_workers_route.node : route.script == null && route.pattern == "${id}-server.staging.example.com/*"])
    error_message = "Origin hosts must bypass the public wildcard Worker."
  }
  assert {
    condition     = alltrue([for id, record in cloudflare_dns_record.node : record.proxied && record.content == "${cloudflare_zero_trust_tunnel_cloudflared.node[id].id}.cfargotunnel.com"])
    error_message = "Only the matching tunnel may receive each node's DNS traffic."
  }
  assert {
    condition     = contains(cloudflare_workers_script.router.migrations.new_sqlite_classes, "Realtime_Hub") && contains(cloudflare_workers_script.router.migrations.new_sqlite_classes, "Server_Hub")
    error_message = "Clean-account bootstrap must include both Durable Object classes."
  }
  assert {
    condition     = length(output.node_tunnel_tokens) == 2 && output.access_client_secret == "synthetic-client-secret"
    error_message = "Provisioning must return private connector and Access credentials for generated configuration."
  }
}

run "generated_token_remains_managed" {
  command = plan
  variables {
    access_client_id            = "synthetic-client-id"
    access_client_secret        = "synthetic-client-secret"
    access_service_token_id     = "service-token-id"
    manage_access_service_token = true
  }
  assert {
    condition     = length(cloudflare_zero_trust_access_service_token.node) == 1
    error_message = "Restoring generated env credentials must not remove their Terraform-managed service token."
  }
}

run "reuse_access_credentials" {
  command = plan
  variables {
    manage_access_service_token = false
    access_client_id            = "provided-id"
    access_client_secret        = "provided-secret"
    access_service_token_id     = "provided-resource-id"
  }
  assert {
    condition     = length(cloudflare_zero_trust_access_service_token.node) == 0 && local.node_access_token == "provided-resource-id"
    error_message = "Existing Access credentials must never be replaced."
  }
}

run "existing_access_needs_resource_identity" {
  command = plan
  variables {
    manage_access_service_token = false
    access_client_id            = "provided-id"
    access_client_secret        = "provided-secret"
  }
  expect_failures = [cloudflare_zero_trust_access_policy.node[0]]
}


run "normal_updates_preserve_existing_namespaces" {
  command = plan
  variables { object_migrations = null }
  assert {
    condition     = cloudflare_workers_script.router.migrations == null
    error_message = "A routine code update must not replay namespace creation."
  }
}
