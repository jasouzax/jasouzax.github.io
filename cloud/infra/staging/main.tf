# This root owns staging only. It never references production Terraform resources/state.
locals {
  api_domain = "api-${var.staging_domain}"
}
resource "cloudflare_pages_project" "site" {
  account_id        = var.account_id
  name              = var.staging_pages_project
  production_branch = var.staging_branch
}

resource "cloudflare_r2_bucket" "assets" {
  account_id = var.account_id
  name       = var.staging_assets_bucket_name
}

resource "cloudflare_workers_kv_namespace" "repositories" {
  account_id = var.account_id
  title      = "${var.staging_worker_name}-repositories"
}

resource "cloudflare_d1_database" "work" {
  account_id       = var.account_id
  name             = "jazu-staging-work"
  read_replication = { mode = "disabled" }
}

resource "terraform_data" "work_migrations" {
  count = var.work_migrations_enabled ? 1 : 0
  triggers_replace = {
    database   = cloudflare_d1_database.work.id
    migrations = sha256(join("", [for f in sort(fileset("${path.module}/../../db/migrations", "*.sql")) : filesha256("${path.module}/../../db/migrations/${f}")]))
  }
  provisioner "local-exec" {
    command     = "node cloud/db/migrate.ts"
    working_dir = "${path.module}/../../.."
    environment = {
      CLOUDFLARE_ACCOUNT_ID = var.account_id
      D1_DATABASE_ID        = cloudflare_d1_database.work.id
    }
  }
}

resource "cloudflare_pages_domain" "site" {
  account_id   = var.account_id
  project_name = cloudflare_pages_project.site.name
  name         = var.staging_domain
}

resource "cloudflare_dns_record" "site" {
  zone_id = var.zone_id
  name    = var.staging_domain
  type    = "CNAME"
  content = cloudflare_pages_project.site.subdomain
  proxied = true
  ttl     = 1
  # Associate the hostname with Pages before routing traffic to it.
  depends_on = [cloudflare_pages_domain.site]
}

resource "cloudflare_dns_record" "api" {
  zone_id = var.zone_id
  name    = local.api_domain
  type    = "CNAME"
  content = cloudflare_pages_project.site.subdomain
  proxied = true
  ttl     = 1
}

resource "cloudflare_workers_script" "router" {
  keep_bindings       = ["secret_text"]
  account_id          = var.account_id
  script_name         = var.staging_worker_name
  main_module         = "worker.js"
  content_file        = var.worker_bundle
  content_sha256      = filesha256(var.worker_bundle)
  compatibility_date  = var.compatibility_date
  compatibility_flags = ["enable_request_signal"]
  bindings_inherit    = "strict"
  migrations          = var.object_migration_enabled ? var.object_migrations : null

  bindings = [for binding in concat([
    { name = "REALTIME", type = "durable_object_namespace", class_name = "Realtime_Hub" },
    { name = "SERVER_HUB", type = "durable_object_namespace", class_name = "Server_Hub" },
    { name = "API_LIVE", type = "durable_object_namespace", class_name = "Api_Live" },
    { name = "DOMAIN", type = "plain_text", text = var.staging_domain },
    { name = "PIPELINE_BRANCH", type = "plain_text", text = var.staging_branch },
    { name = "API_ORIGIN", type = "plain_text", text = "https://${local.api_domain}" },
    { name = "PAGES_ORIGIN", type = "plain_text", text = "https://${cloudflare_pages_project.site.subdomain}" },
    { name = "PUBLIC_PROJECTS", type = "plain_text", text = var.public_projects },
    { name = "PUBLIC_PROJECTS_MANIFEST", type = "plain_text", text = "/projects/git.json" },
    { name = "PROJECT_CLONE_ORIGINS", type = "plain_text", text = var.project_clone_origins },
    { name = "PERSONAL_ORIGIN", type = "plain_text", text = var.personal_origin },
    { name = "NODE_ORIGINS", type = "plain_text", text = jsonencode({ staging = var.personal_origin }) },
    { name = "ASSETS", type = "r2_bucket", bucket_name = cloudflare_r2_bucket.assets.name },
    { name = "REPOSITORIES", type = "kv_namespace", namespace_id = cloudflare_workers_kv_namespace.repositories.id },
    { name = "DB", type = "d1", id = cloudflare_d1_database.work.id },
    { name = "WORK_OWNER_EMAIL", type = "plain_text", text = var.work_owner_email },
    { name = "GOOGLE_ADMIN_SUB", type = "secret_text", text = var.google_admin_sub },
    { name = "OWNER_CLAIM_HASH", type = "secret_text", text = var.owner_claim_hash },
    { name = "GOOGLE_CLIENT_ID", type = "plain_text", text = var.google_client_id },
    { name = "GOOGLE_CLIENT_SECRET", type = "secret_text", text = var.google_client_secret },
    { name = "WORK_FALLBACK_KEY", type = "secret_text", text = var.work_fallback_key },
    { name = "VAPID_PUBLIC_KEY", type = "plain_text", text = var.vapid_public_key },
    { name = "VAPID_PRIVATE_KEY", type = "secret_text", text = var.vapid_private_key },
    { name = "VAPID_SUBJECT", type = "plain_text", text = var.vapid_subject },
    { name = "ORIGIN_HMAC_SECRET", type = "secret_text", text = var.origin_hmac_secret },
    { name = "ACCESS_CLIENT_ID", type = "secret_text", text = var.access_client_id },
    { name = "ACCESS_CLIENT_SECRET", type = "secret_text", text = var.access_client_secret },
    ],
    var.server_agent_secret == null && !contains(var.inherited_secret_names, "SERVER_AGENT_SECRET") ? [] : [{ name = "SERVER_AGENT_SECRET", type = "secret_text", text = var.server_agent_secret }],
    var.auth_jwt_secret == null && !contains(var.inherited_secret_names, "AUTH_JWT_SECRET") ? [] : [{ name = "AUTH_JWT_SECRET", type = "secret_text", text = var.auth_jwt_secret }],
    var.pipeline_secret == null && !contains(var.inherited_secret_names, "PIPELINE_SECRET") ? [] : [{ name = "PIPELINE_SECRET", type = "secret_text", text = var.pipeline_secret }],
  ) : merge(binding, contains(var.inherited_secret_names, binding.name) ? { type = "inherit", text = null } : {})]
  depends_on = [terraform_data.work_migrations]
}

resource "cloudflare_workers_script_subdomain" "router" {
  account_id       = var.account_id
  script_name      = cloudflare_workers_script.router.script_name
  enabled          = false
  previews_enabled = false
}

resource "cloudflare_workers_route" "router" {
  zone_id    = var.zone_id
  pattern    = "${var.staging_domain}/*"
  script     = cloudflare_workers_script.router.script_name
  depends_on = [cloudflare_dns_record.site]
}

resource "cloudflare_workers_route" "api" {
  zone_id    = var.zone_id
  pattern    = "${local.api_domain}/*"
  script     = cloudflare_workers_script.router.script_name
  depends_on = [cloudflare_dns_record.api]
}

resource "cloudflare_workers_custom_domain" "repositories" {
  account_id = var.account_id
  zone_id    = var.zone_id
  hostname   = "repo.${var.staging_domain}"
  service    = cloudflare_workers_script.router.script_name
}

# A production wildcard route can otherwise intercept this nested custom domain.
resource "cloudflare_workers_route" "repositories" {
  zone_id    = var.zone_id
  pattern    = "repo.${var.staging_domain}/*"
  script     = cloudflare_workers_script.router.script_name
  depends_on = [cloudflare_workers_custom_domain.repositories]
}
