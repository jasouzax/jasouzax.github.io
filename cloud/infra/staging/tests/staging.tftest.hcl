mock_provider "cloudflare" {
  mock_resource "cloudflare_pages_project" {
    defaults = { subdomain = "allocated-staging-123.pages.dev" }
  }
}

run "do_not_replay_existing_migration" {
  command = plan
  variables {
    object_migration_enabled = false
  }
  assert {
    condition     = cloudflare_workers_script.router.migrations == null
    error_message = "Existing namespaces must be preserved without replaying the initial migration."
  }
}

run "preserve_existing_signing_key" {
  command = plan
  variables {
    inherited_secret_names = ["VAPID_PRIVATE_KEY"]
  }
  assert {
    condition     = one([for binding in cloudflare_workers_script.router.bindings : binding.type if binding.name == "VAPID_PRIVATE_KEY"]) == "inherit" && one([for binding in cloudflare_workers_script.router.bindings : binding.text if binding.name == "VAPID_PRIVATE_KEY"]) == null
    error_message = "An existing signing key must be inherited without sending an empty or replacement value."
  }
}

run "inherit_optional_secrets_without_local_copies" {
  command = plan
  variables {
    inherited_secret_names = ["AUTH_JWT_SECRET", "SERVER_AGENT_SECRET", "PIPELINE_SECRET"]
    auth_jwt_secret        = null
    server_agent_secret    = null
  }
  assert {
    condition     = alltrue([for name in ["AUTH_JWT_SECRET", "SERVER_AGENT_SECRET", "PIPELINE_SECRET"] : one([for binding in cloudflare_workers_script.router.bindings : binding.type if binding.name == name]) == "inherit" && one([for binding in cloudflare_workers_script.router.bindings : binding.text if binding.name == name]) == null])
    error_message = "Optional secrets must remain inherited even when their local values are absent."
  }
}

run "preserve_owner_identity_and_database_defaults" {
  command = plan
  variables {
    inherited_secret_names = ["GOOGLE_ADMIN_SUB", "OWNER_CLAIM_HASH"]
    google_admin_sub       = ""
    owner_claim_hash       = ""
  }
  assert {
    condition     = alltrue([for name in ["GOOGLE_ADMIN_SUB", "OWNER_CLAIM_HASH"] : one([for binding in cloudflare_workers_script.router.bindings : binding.type if binding.name == name]) == "inherit"])
    error_message = "An update must retain the deployed owner identity when local copies are unavailable."
  }
  assert {
    condition     = cloudflare_d1_database.work.read_replication.mode == "disabled"
    error_message = "The existing staging database replication mode must be explicit."
  }
  assert {
    condition     = cloudflare_workers_script.router.bindings_inherit == "strict"
    error_message = "Missing inherited bindings must fail the upload rather than silently disappear."
  }
}

variables {
  work_migrations_enabled = false
  account_id              = "test-account"
  zone_id                 = "test-zone"
  worker_bundle           = "tests/fixtures/worker.js"
  origin_hmac_secret      = "test-hmac-secret-with-more-than-32-characters"
  server_agent_secret     = "test-server-agent-secret-with-more-than-32-characters"
  access_client_id        = "test-client-id"
  access_client_secret    = "test-client-secret"
  work_fallback_key       = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
  project_clone_origins   = "{\"demo\":\"https://github.com/team/demo.git\"}"
}

run "staging_resources_and_routing" {
  command = apply

  assert {
    condition     = cloudflare_workers_custom_domain.repositories.hostname == "repo.${var.staging_domain}" && cloudflare_workers_custom_domain.repositories.service == cloudflare_workers_script.router.script_name && cloudflare_workers_route.repositories.pattern == "repo.${var.staging_domain}/*" && cloudflare_workers_route.repositories.script == cloudflare_workers_script.router.script_name
    error_message = "The staging repository custom domain must invoke only the staging Worker."
  }

  assert {
    condition     = cloudflare_workers_kv_namespace.repositories.title == "${var.staging_worker_name}-repositories" && anytrue([for binding in cloudflare_workers_script.router.bindings : binding.name == "REPOSITORIES" && binding.type == "kv_namespace" && binding.namespace_id == cloudflare_workers_kv_namespace.repositories.id])
    error_message = "Repository source metadata must use the staging Worker's own KV namespace."
  }

  assert {
    condition     = anytrue([for binding in cloudflare_workers_script.router.bindings : binding.name == "REALTIME" && binding.type == "durable_object_namespace" && binding.class_name == "Realtime_Hub"]) && anytrue([for binding in cloudflare_workers_script.router.bindings : binding.name == "SERVER_HUB" && binding.type == "durable_object_namespace" && binding.class_name == "Server_Hub"])
    error_message = "Bind the staging realtime and server Durable Object classes."
  }
  assert {
    condition     = cloudflare_workers_script.router.migrations.old_tag == null && cloudflare_workers_script.router.migrations.new_tag == "server-v1" && toset(cloudflare_workers_script.router.migrations.new_sqlite_classes) == toset(["Realtime_Hub", "Server_Hub", "Api_Live"])
    error_message = "A fresh staging Worker creates all three transports without assuming an earlier migration."
  }

  assert {
    condition     = cloudflare_pages_project.site.name == "jazu-staging" && cloudflare_pages_project.site.production_branch == "staging"
    error_message = "Staging needs a separate Pages project whose production branch is staging."
  }
  assert {
    condition     = cloudflare_r2_bucket.assets.name == "jazu-staging-assets"
    error_message = "Staging must not upload to the production bucket."
  }
  assert {
    condition     = cloudflare_dns_record.site.name == "staging.jasouza.com" && cloudflare_dns_record.site.proxied && cloudflare_dns_record.site.content == cloudflare_pages_project.site.subdomain
    error_message = "The staging hostname must route through Cloudflare to the allocated Pages hostname."
  }
  assert {
    condition     = cloudflare_pages_domain.site.project_name == cloudflare_pages_project.site.name && cloudflare_pages_domain.site.name == cloudflare_dns_record.site.name
    error_message = "The DNS hostname must also be associated with the Pages project."
  }
  assert {
    condition     = cloudflare_workers_route.router.pattern == "staging.jasouza.com/*" && cloudflare_workers_route.router.script == cloudflare_workers_script.router.script_name && !cloudflare_workers_script_subdomain.router.enabled
    error_message = "Only the staging domain should route to this Worker."
  }
  assert {
    condition     = one([for binding in cloudflare_workers_script.router.bindings : binding.text if binding.name == "PAGES_ORIGIN"]) == "https://allocated-staging-123.pages.dev"
    error_message = "Use the actual allocated Pages origin rather than guessing its hostname."
  }
  assert {
    condition     = one([for binding in cloudflare_workers_script.router.bindings : binding.bucket_name if binding.name == "ASSETS"]) == cloudflare_r2_bucket.assets.name
    error_message = "The staging Worker must serve its own R2 bucket."
  }
  assert {
    condition     = one([for binding in cloudflare_workers_script.router.bindings : binding.text if binding.name == "PROJECT_CLONE_ORIGINS"]) == var.project_clone_origins
    error_message = "The Worker needs the XML-derived public clone origins for provider-first reads."
  }
  assert {
    condition     = toset([for binding in cloudflare_workers_script.router.bindings : binding.name if binding.type == "secret_text"]) == toset(["ORIGIN_HMAC_SECRET", "ACCESS_CLIENT_ID", "ACCESS_CLIENT_SECRET", "GOOGLE_CLIENT_SECRET", "GOOGLE_ADMIN_SUB", "OWNER_CLAIM_HASH", "WORK_FALLBACK_KEY", "VAPID_PRIVATE_KEY", "SERVER_AGENT_SECRET"])
    error_message = "Provision personal-origin and Work secrets with the Worker."
  }
  assert {
    condition     = cloudflare_d1_database.work.name == "jazu-staging-work" && one([for binding in cloudflare_workers_script.router.bindings : binding.id if binding.name == "DB"]) == cloudflare_d1_database.work.id
    error_message = "Work must use a separate staging D1 database."
  }
}


run "fresh_staging_has_all_transports" {
  command = plan
  assert {
    condition     = toset(cloudflare_workers_script.router.migrations.new_sqlite_classes) == toset(["Realtime_Hub", "Server_Hub", "Api_Live"])
    error_message = "A clean staging Worker needs all three SQLite transports."
  }
}
