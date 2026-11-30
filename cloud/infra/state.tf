variable "state_bucket_name" {
  type        = string
  default     = null
  description = "Private remote-state bucket bootstrapped and imported by the cloud action."
}

resource "cloudflare_r2_bucket" "state" {
  count      = var.state_bucket_name == null ? 0 : 1
  account_id = var.account_id
  name       = var.state_bucket_name
  lifecycle { prevent_destroy = true }
}

output "state_bucket" {
  value = var.state_bucket_name
}
