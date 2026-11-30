resource "cloudflare_pages_domain" "site" {
  account_id   = var.account_id
  project_name = cloudflare_pages_project.site.name
  name         = var.domain
}

resource "cloudflare_dns_record" "site" {
  for_each   = toset([var.domain, "*.${var.domain}"])
  zone_id    = var.zone_id
  name       = each.value
  type       = "CNAME"
  content    = cloudflare_pages_project.site.subdomain
  proxied    = true
  ttl        = 1
  depends_on = [cloudflare_pages_domain.site]
}
