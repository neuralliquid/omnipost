output "resource_group_name" {
  value = azurerm_resource_group.this.name
}

output "web_app_name" {
  value = azurerm_linux_web_app.web.name
}

output "web_app_default_hostname" {
  value = azurerm_linux_web_app.web.default_hostname
}

# Needed for the asuid TXT record in celladore/celladore-org's DNS stack.
output "web_app_custom_domain_verification_id" {
  value     = azurerm_linux_web_app.web.custom_domain_verification_id
  sensitive = true
}

output "custom_hostname" {
  value = var.enable_custom_hostname ? var.custom_hostname : null
}

output "key_vault_name" {
  value = azurerm_key_vault.this.name
}

output "app_postgresql_server_name" {
  value = azurerm_postgresql_flexible_server.app.name
}

output "scheduler_job_name" {
  value = var.enable_scheduler_processor ? azurerm_container_app_job.scheduler[0].name : null
}

output "web_key_vault_identity_client_id" {
  value = azurerm_user_assigned_identity.web_key_vault.client_id
}

output "media_storage_account_name" {
  value = azurerm_storage_account.media.name
}

output "media_container_url" {
  value = "${azurerm_storage_account.media.primary_blob_endpoint}${azurerm_storage_container.media.name}"
}
