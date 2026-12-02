output "staging_url" {
  value = "https://${var.staging_domain}"
}

output "api_origin" {
  value = "https://${local.api_domain}"
}

output "work_database_id" {
  value = cloudflare_d1_database.work.id
}

output "pages_origin" {
  value = "https://${cloudflare_pages_project.site.subdomain}"
}

output "assets_bucket" {
  value = cloudflare_r2_bucket.assets.name
}

output "repository_namespace_id" {
  value = cloudflare_workers_kv_namespace.repositories.id
}

output "repository_origin" {
  value = "https://${cloudflare_workers_custom_domain.repositories.hostname}"
}

output "worker_name" {
  value = cloudflare_workers_script.router.script_name
}

output "domain_status" {
  value = cloudflare_pages_domain.site.status
}
