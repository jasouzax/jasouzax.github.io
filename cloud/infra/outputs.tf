output "pages_origin" {
  value = local.pages_origin
}

output "api_origin" {
  value = "https://api.${var.domain}"
}

output "assets_bucket" {
  value = cloudflare_r2_bucket.assets.name
}

output "kv_namespace_id" {
  value = cloudflare_workers_kv_namespace.registry.id
}

output "repository_namespace_id" {
  value = cloudflare_workers_kv_namespace.repositories.id
}

output "d1_database_id" {
  value = cloudflare_d1_database.db.id
}
