locals {
  pages_origin = coalesce(var.pages_origin, "https://${cloudflare_pages_project.site.subdomain}")

  plain_bindings = concat(
    [
      { name = "DOMAIN", type = "plain_text", text = var.domain },
      { name = "PIPELINE_BRANCH", type = "plain_text", text = var.production_branch },
      { name = "API_ORIGIN", type = "plain_text", text = "https://api.${var.domain}" },
      { name = "INFRA_REVISION", type = "plain_text", text = var.infra_revision },
      { name = "PAGES_ORIGIN", type = "plain_text", text = local.pages_origin },
      { name = "NODE_ORIGINS", type = "plain_text", text = jsonencode({ for id, node in var.nodes : id => "https://${id}-server.${var.domain}" }) },
      { name = "PUBLIC_PROJECTS", type = "plain_text", text = var.public_projects },
      { name = "PUBLIC_PROJECTS_MANIFEST", type = "plain_text", text = "/projects/git.json" },
      { name = "PROJECT_CLONE_ORIGINS", type = "plain_text", text = var.project_clone_origins },
      { name = "WORK_OWNER_EMAIL", type = "plain_text", text = var.work_owner_email },
    ],
    var.personal_origin == null ? [] : [{ name = "PERSONAL_ORIGIN", type = "plain_text", text = var.personal_origin }],
  )

  secret_bindings = concat(
    var.google_client_id == null ? [] : [{ name = "GOOGLE_CLIENT_ID", type = "secret_text", text = var.google_client_id }],
    var.google_client_secret == null ? [] : [{ name = "GOOGLE_CLIENT_SECRET", type = "secret_text", text = var.google_client_secret }],
    var.google_admin_sub == null ? [] : [{ name = "GOOGLE_ADMIN_SUB", type = "secret_text", text = var.google_admin_sub }],
    var.owner_claim_hash == null ? [] : [{ name = "OWNER_CLAIM_HASH", type = "secret_text", text = var.owner_claim_hash }],
    var.auth_jwt_secret == null ? [] : [{ name = "AUTH_JWT_SECRET", type = "secret_text", text = var.auth_jwt_secret }],
    var.pipeline_secret == null ? [] : [{ name = "PIPELINE_SECRET", type = "secret_text", text = var.pipeline_secret }],
    var.origin_hmac_secret == null ? [] : [{ name = "ORIGIN_HMAC_SECRET", type = "secret_text", text = var.origin_hmac_secret }],
    var.server_agent_secret == null ? [] : [{ name = "SERVER_AGENT_SECRET", type = "secret_text", text = var.server_agent_secret }],
    var.work_fallback_key == null ? [] : [{ name = "WORK_FALLBACK_KEY", type = "secret_text", text = var.work_fallback_key }],
    var.vapid_public_key == null ? [] : [{ name = "VAPID_PUBLIC_KEY", type = "plain_text", text = var.vapid_public_key }],
    var.vapid_private_key == null ? [] : [{ name = "VAPID_PRIVATE_KEY", type = "secret_text", text = var.vapid_private_key }],
    var.vapid_subject == null ? [] : [{ name = "VAPID_SUBJECT", type = "plain_text", text = var.vapid_subject }],
    local.node_access_id == null ? [] : [{ name = "ACCESS_CLIENT_ID", type = "secret_text", text = local.node_access_id }],
    local.node_access_secret == null ? [] : [{ name = "ACCESS_CLIENT_SECRET", type = "secret_text", text = local.node_access_secret }],
  )

  resource_bindings = [
    { name = "ASSETS", type = "r2_bucket", bucket_name = cloudflare_r2_bucket.assets.name },
    { name = "REGISTRY", type = "kv_namespace", namespace_id = cloudflare_workers_kv_namespace.registry.id },
    { name = "REPOSITORIES", type = "kv_namespace", namespace_id = cloudflare_workers_kv_namespace.repositories.id },
    { name = "DB", type = "d1", id = cloudflare_d1_database.db.id },
    { name = "SERVER_HUB", type = "durable_object_namespace", class_name = "Server_Hub" },
    { name = "API_LIVE", type = "durable_object_namespace", class_name = "Api_Live" },
    { name = "REALTIME", type = "durable_object_namespace", class_name = "Realtime_Hub" },
  ]

  route_patterns = ["${var.domain}/*", "*.${var.domain}/*"]
}

# ---- Storage ----
resource "cloudflare_r2_bucket" "assets" {
  account_id = var.account_id
  name       = var.assets_bucket_name
}

resource "cloudflare_workers_kv_namespace" "registry" {
  account_id = var.account_id
  title      = var.kv_namespace_title
}

resource "cloudflare_workers_kv_namespace" "repositories" {
  account_id = var.account_id
  title      = "${var.worker_name}-repositories"
}

resource "cloudflare_d1_database" "db" {
  account_id = var.account_id
  name       = var.d1_database_name
}

# ---- Pages project (content is uploaded by `deploy`, see README) ----
resource "cloudflare_pages_project" "site" {
  account_id        = var.account_id
  name              = var.pages_project
  production_branch = var.production_branch
}

# ---- Large media -> R2 ----
resource "aws_s3_object" "large_assets" {
  for_each = { for asset in var.large_assets : asset.key => asset }

  bucket       = cloudflare_r2_bucket.assets.name
  key          = each.value.key
  source       = each.value.file
  etag         = filemd5(each.value.file)
  content_type = each.value.content_type
}

# ---- Worker ----
resource "cloudflare_workers_script" "router" {
  depends_on          = [terraform_data.d1_migrations, cloudflare_dns_record.node]
  account_id          = var.account_id
  script_name         = var.worker_name
  main_module         = "worker.js"
  content             = file(var.worker_bundle)
  compatibility_date  = var.compatibility_date
  compatibility_flags = ["enable_request_signal"]
  # A clean account needs both cloud transports on the first Worker deployment.
  migrations = var.object_migrations

  bindings      = concat(local.plain_bindings, local.resource_bindings, local.secret_bindings)
  keep_bindings = ["secret_text"]
}

resource "cloudflare_workers_script_subdomain" "router" {
  account_id  = var.account_id
  script_name = cloudflare_workers_script.router.script_name
  enabled     = var.workers_dev
}

resource "cloudflare_workers_route" "router" {
  for_each = toset(local.route_patterns)

  zone_id = var.zone_id
  pattern = each.value
  script  = cloudflare_workers_script.router.script_name
}

# ---- D1 migrations (applied through the D1 HTTP API; tracked in d1_migrations) ----
resource "terraform_data" "d1_migrations" {
  count = var.migrations_enabled ? 1 : 0
  triggers_replace = {
    database   = cloudflare_d1_database.db.id
    migrations = sha256(join("", [for f in sort(fileset("${path.module}/../db/migrations", "*.sql")) : filesha256("${path.module}/../db/migrations/${f}")]))
  }

  provisioner "local-exec" {
    interpreter = var.migration_runner
    command     = abspath("${path.module}/../db/migrate.ts")
    working_dir = "${path.module}/../.."
    environment = {
      CLOUDFLARE_ACCOUNT_ID = var.account_id
      D1_DATABASE_ID        = cloudflare_d1_database.db.id
    }
  }
}

moved {
  from = terraform_data.d1_migrations
  to   = terraform_data.d1_migrations[0]
}
