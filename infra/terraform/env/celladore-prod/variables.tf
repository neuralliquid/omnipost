variable "subscription_id" {
  type        = string
  description = "Target Azure subscription. Must be the replacement celladore-sub."
  default     = "9703d718-09b0-42ce-8e80-5534ba074514"

  validation {
    condition     = var.subscription_id == "9703d718-09b0-42ce-8e80-5534ba074514"
    error_message = "subscription_id must be the replacement celladore-sub (9703d718-09b0-42ce-8e80-5534ba074514). Edit this validation deliberately if the target ever changes."
  }
}

variable "location" {
  type        = string
  description = "Azure region for every OmniPost resource. westeurope refuses new resources on celladore-sub (RequestDisallowedByAzure), so this follows the other Celladore products."
  default     = "southafricanorth"
}

variable "resource_group_name" {
  type        = string
  description = "Resource group for the OmniPost runtime on celladore-sub."
  default     = "cel-prod-omnipost-rg"
}

variable "app_service_sku" {
  type        = string
  description = "Linux App Service plan SKU. B1 matches the NeuralLiquid dev runtime."
  default     = "B1"
}

variable "custom_hostname" {
  type        = string
  description = "Public OmniPost hostname. DNS is owned by celladore/celladore-org (Cloudflare)."
  default     = "omnipost.celladoresystems.com"
}

variable "enable_custom_hostname" {
  type        = bool
  description = "Bind custom_hostname with an App Service managed certificate. Needs the CNAME and asuid TXT records to resolve first; Azure validates live DNS at apply time. Both records went live in celladore-org on 2026-12-17."
  default     = true
}

variable "enable_scheduler_processor" {
  type        = bool
  description = "Run the durable scheduler processor every two minutes as a Container Apps Job."
  default     = true
}

variable "app_postgresql_administrator_login" {
  type        = string
  description = "Administrator login for the OmniPost PostgreSQL server."
  default     = "omnipostadmin"
}

variable "app_postgresql_database_name" {
  type        = string
  description = "Database used only by the OmniPost web application."
  default     = "omnipost_app"
}

variable "app_postgresql_storage_mb" {
  type        = number
  description = "Storage allocated to the OmniPost PostgreSQL server."
  default     = 32768
}

variable "app_postgresql_backup_retention_days" {
  type        = number
  description = "Backup retention for the OmniPost PostgreSQL server."
  default     = 7
}

variable "deployment_principal_object_id" {
  type        = string
  description = "Object ID (not client ID) of the GitHub Actions OIDC service principal that deploys OmniPost to celladore-sub. Granted Key Vault Secrets Officer so it can write Terraform-generated secrets and read the database URL during deploys."
}

variable "operator_principal_object_id" {
  type        = string
  description = "Optional object ID of a human operator who needs Key Vault Secrets Officer (for adding OAuth, Sluice and Mystira secrets by hand)."
  default     = null
}
