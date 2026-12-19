# OmniPost runtime on the replacement celladore-sub.
#
# Mirrors infra/terraform/env/dev (the NeuralLiquid runtime) with these
# deliberate differences:
#   - Everything lives in one region (southafricanorth). celladore-sub refuses
#     new resources in westeurope.
#   - No product-owned Sluice/LiteLLM gateway or its PostgreSQL server. OmniPost
#     uses Celladore's shared Sluice gateway; the deploy workflow wires the
#     gateway URL and the OmniPost virtual key from Key Vault.
#   - JWT_SECRET, CRON_SECRET and the scheduler identity are set here instead of
#     by hand or by a post-apply CLI step.
#   - The custom hostname and its managed certificate are off until DNS exists.

locals {
  org         = "cel"
  environment = "prod"
  project     = "omnipost"
  base        = "${local.org}-${local.environment}-${local.project}"

  tags = {
    org         = local.org
    environment = local.environment
    project     = local.project
    managedBy   = "terraform"
  }

  public_hostname = var.enable_custom_hostname ? var.custom_hostname : "${local.base}-web.azurewebsites.net"

  app_postgresql_url = format(
    "postgresql://%s:%s@%s:5432/%s?sslmode=require",
    var.app_postgresql_administrator_login,
    urlencode(random_password.app_postgresql.result),
    azurerm_postgresql_flexible_server.app.fqdn,
    var.app_postgresql_database_name
  )

  scheduler_enabled = var.enable_scheduler_processor

  # value_wo is not stored in state, so Terraform only rewrites a secret when
  # value_wo_version changes. Derive each version from its value so a changed
  # input (for example a new database name) updates the stored secret. 48 bits
  # of the hash keep the number exact, and adding 1 keeps it at least 1.
  secret_versions = {
    jwt_secret                    = 1 + parseint(substr(sha256(random_password.jwt_secret.result), 0, 12), 16)
    platform_token_encryption_key = 1 + parseint(substr(sha256(random_id.platform_token_encryption_key.b64_std), 0, 12), 16)
    app_database_url              = 1 + parseint(substr(sha256(local.app_postgresql_url), 0, 12), 16)
    scheduler_cron                = 1 + parseint(substr(sha256(random_password.scheduler_cron.result), 0, 12), 16)
  }
}

data "azurerm_client_config" "current" {}

resource "azurerm_resource_group" "this" {
  name     = var.resource_group_name
  location = var.location
  tags     = local.tags
}

# ── Web app ────────────────────────────────────────────────────────────────

resource "azurerm_service_plan" "this" {
  name                = "${local.base}-asp"
  resource_group_name = azurerm_resource_group.this.name
  location            = azurerm_resource_group.this.location
  os_type             = "Linux"
  sku_name            = var.app_service_sku
  tags                = local.tags
}

resource "azurerm_user_assigned_identity" "web_key_vault" {
  name                = "${local.base}-web-kv-id"
  resource_group_name = azurerm_resource_group.this.name
  location            = azurerm_resource_group.this.location
  tags                = merge(local.tags, { component = "web-key-vault-identity" })
}

resource "azurerm_linux_web_app" "web" {
  name                    = "${local.base}-web"
  resource_group_name     = azurerm_resource_group.this.name
  location                = azurerm_resource_group.this.location
  service_plan_id         = azurerm_service_plan.this.id
  https_only              = true
  client_affinity_enabled = true
  tags                    = local.tags

  identity {
    type         = "SystemAssigned, UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.web_key_vault.id]
  }

  key_vault_reference_identity_id = azurerm_user_assigned_identity.web_key_vault.id

  site_config {
    always_on = true
    application_stack { node_version = "20-lts" }
    app_command_line    = "node server.js"
    http2_enabled       = true
    minimum_tls_version = "1.2"
    ftps_state          = "Disabled"
    use_32_bit_worker   = true
  }

  app_settings = merge(
    {
      SCM_DO_BUILD_DURING_DEPLOYMENT        = "false"
      WEBSITES_ENABLE_APP_SERVICE_STORAGE   = "false"
      WEBSITE_NODE_DEFAULT_VERSION          = "~20"
      NODE_ENV                              = "production"
      NEXT_PUBLIC_SITE_URL                  = "https://${local.public_hostname}"
      PORT                                  = "8080"
      WEBSITES_PORT                         = "8080"
      WEBSITE_RUN_FROM_PACKAGE              = "1"
      ENABLE_ORYX_BUILD                     = "false"
      WEBSITE_STARTUP_FILE                  = "startup.sh"
      ENVIRONMENT                           = local.environment
      ORG                                   = local.org
      PROJECT                               = local.project
      APPLICATIONINSIGHTS_CONNECTION_STRING = azurerm_application_insights.this.connection_string
      JWT_SECRET                            = "@Microsoft.KeyVault(SecretUri=${azurerm_key_vault_secret.jwt_secret.versionless_id})"
      # Set even when the scheduler job is off, because app_settings changes are
      # ignored after creation and enabling the job later must not leave the
      # processor route without its secret.
      CRON_SECRET                          = "@Microsoft.KeyVault(SecretUri=${azurerm_key_vault_secret.scheduler_cron.versionless_id})"
      SCHEDULER_CRON_SECRET_URI            = azurerm_key_vault_secret.scheduler_cron.versionless_id
      SCHEDULER_MANAGED_IDENTITY_CLIENT_ID = azurerm_user_assigned_identity.web_key_vault.client_id
    }
  )

  connection_string {
    name  = "DATABASE_URL"
    type  = "PostgreSQL"
    value = "@Microsoft.KeyVault(SecretUri=${azurerm_key_vault_secret.app_database_url.versionless_id})"
  }

  connection_string {
    name  = "PLATFORM_TOKEN_ENCRYPTION_KEY"
    type  = "Custom"
    value = "@Microsoft.KeyVault(SecretUri=${azurerm_key_vault_secret.platform_token_encryption_key.versionless_id})"
  }

  # Same as the dev stack: app settings and site config are seeded here at
  # creation, then owned by the deploy workflow and by operators (OAuth,
  # Mystira Identity, Sluice), so later applies do not wipe them.
  lifecycle {
    ignore_changes = [
      app_settings,
      logs,
      site_config,
    ]
  }
}

# ── Custom hostname (enable only after DNS resolves) ───────────────────────

resource "azurerm_app_service_custom_hostname_binding" "web" {
  count = var.enable_custom_hostname ? 1 : 0

  hostname            = var.custom_hostname
  app_service_name    = azurerm_linux_web_app.web.name
  resource_group_name = azurerm_resource_group.this.name

  # The certificate binding below owns SSL state.
  lifecycle {
    ignore_changes = [ssl_state, thumbprint]
  }
}

resource "azurerm_app_service_managed_certificate" "web" {
  count = var.enable_custom_hostname ? 1 : 0

  custom_hostname_binding_id = azurerm_app_service_custom_hostname_binding.web[0].id
  tags                       = local.tags
}

resource "azurerm_app_service_certificate_binding" "web" {
  count = var.enable_custom_hostname ? 1 : 0

  hostname_binding_id = azurerm_app_service_custom_hostname_binding.web[0].id
  certificate_id      = azurerm_app_service_managed_certificate.web[0].id
  ssl_state           = "SniEnabled"
}

# ── Observability ──────────────────────────────────────────────────────────

resource "azurerm_log_analytics_workspace" "this" {
  name                         = "${local.base}-law"
  resource_group_name          = azurerm_resource_group.this.name
  location                     = azurerm_resource_group.this.location
  sku                          = "PerGB2018"
  retention_in_days            = 30
  local_authentication_enabled = false
  tags                         = local.tags
}

resource "azurerm_monitor_diagnostic_setting" "web" {
  name                           = "${local.base}-web-diagnostics"
  target_resource_id             = azurerm_linux_web_app.web.id
  log_analytics_workspace_id     = azurerm_log_analytics_workspace.this.id
  log_analytics_destination_type = "Dedicated"

  enabled_log {
    category_group = "allLogs"
  }

  enabled_metric {
    category = "AllMetrics"
  }
}

resource "azurerm_application_insights" "this" {
  name                = "${local.base}-ai"
  resource_group_name = azurerm_resource_group.this.name
  location            = azurerm_resource_group.this.location
  application_type    = "web"
  sampling_percentage = 0
  workspace_id        = azurerm_log_analytics_workspace.this.id
  tags                = local.tags
}

resource "azurerm_monitor_metric_alert" "high_5xx_errors" {
  name                = "${local.base}-ai-high-5xx-errors"
  resource_group_name = azurerm_resource_group.this.name
  scopes              = [azurerm_linux_web_app.web.id]
  description         = "Alert when HTTP 5xx errors exceed threshold"
  severity            = 2
  auto_mitigate       = false
  frequency           = "PT5M"
  window_size         = "PT5M"
  tags                = local.tags

  criteria {
    metric_namespace = "Microsoft.Web/sites"
    metric_name      = "Http5xx"
    aggregation      = "Total"
    operator         = "GreaterThan"
    threshold        = 10
  }
}

resource "azurerm_monitor_metric_alert" "high_response_time" {
  name                = "${local.base}-ai-high-response-time"
  resource_group_name = azurerm_resource_group.this.name
  scopes              = [azurerm_linux_web_app.web.id]
  description         = "Alert when average response time exceeds 2 seconds"
  severity            = 3
  auto_mitigate       = false
  frequency           = "PT5M"
  window_size         = "PT15M"
  tags                = local.tags

  criteria {
    metric_namespace = "Microsoft.Web/sites"
    metric_name      = "AverageResponseTime"
    aggregation      = "Average"
    operator         = "GreaterThan"
    threshold        = 2
  }
}

resource "azurerm_monitor_metric_alert" "high_memory" {
  name                = "${local.base}-ai-high-memory"
  resource_group_name = azurerm_resource_group.this.name
  scopes              = [azurerm_linux_web_app.web.id]
  description         = "Alert when memory working set exceeds 1GB"
  severity            = 3
  auto_mitigate       = false
  frequency           = "PT5M"
  window_size         = "PT15M"
  tags                = local.tags

  criteria {
    metric_namespace = "Microsoft.Web/sites"
    metric_name      = "MemoryWorkingSet"
    aggregation      = "Average"
    operator         = "GreaterThan"
    threshold        = 1073741824
  }
}

# ── Key Vault ──────────────────────────────────────────────────────────────

resource "azurerm_key_vault" "this" {
  name                            = "${local.base}-kv"
  resource_group_name             = azurerm_resource_group.this.name
  location                        = azurerm_resource_group.this.location
  tenant_id                       = data.azurerm_client_config.current.tenant_id
  sku_name                        = "standard"
  enabled_for_deployment          = false
  enabled_for_disk_encryption     = false
  enabled_for_template_deployment = true
  rbac_authorization_enabled      = true
  purge_protection_enabled        = true
  soft_delete_retention_days      = 90
  public_network_access_enabled   = true
  tags                            = merge(local.tags, { component = "secrets" })

  network_acls {
    default_action = "Allow"
    bypass         = "AzureServices"
  }
}

resource "azurerm_role_assignment" "web_key_vault_secrets_user" {
  scope                = azurerm_key_vault.this.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_linux_web_app.web.identity[0].principal_id
}

resource "azurerm_role_assignment" "web_identity_key_vault_secrets_user" {
  scope                = azurerm_key_vault.this.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.web_key_vault.principal_id
}

resource "azurerm_role_assignment" "deployment_key_vault_secrets_officer" {
  scope                = azurerm_key_vault.this.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = var.deployment_principal_object_id
}

resource "azurerm_role_assignment" "operator_key_vault_secrets_officer" {
  count = var.operator_principal_object_id == null ? 0 : 1

  scope                = azurerm_key_vault.this.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = var.operator_principal_object_id
}

resource "random_password" "jwt_secret" {
  length  = 64
  special = false
}

resource "azurerm_key_vault_secret" "jwt_secret" {
  name             = "omnipost-jwt-secret"
  value_wo         = random_password.jwt_secret.result
  value_wo_version = local.secret_versions.jwt_secret
  key_vault_id     = azurerm_key_vault.this.id
  content_type     = "JWT signing secret"
  tags             = merge(local.tags, { component = "auth" })

  depends_on = [azurerm_role_assignment.deployment_key_vault_secrets_officer]
}

resource "random_id" "platform_token_encryption_key" {
  byte_length = 32
}

resource "azurerm_key_vault_secret" "platform_token_encryption_key" {
  name             = "omnipost-platform-token-encryption-key"
  value_wo         = random_id.platform_token_encryption_key.b64_std
  value_wo_version = local.secret_versions.platform_token_encryption_key
  key_vault_id     = azurerm_key_vault.this.id
  content_type     = "AES-256-GCM key for provider token encryption"
  tags             = merge(local.tags, { component = "platform-oauth" })

  depends_on = [azurerm_role_assignment.deployment_key_vault_secrets_officer]
}

# ── Media storage (post images and videos) ─────────────────────────────────
#
# Private container. The web app writes and reads it with its user-assigned
# identity (no account keys or SAS), and serves files to the platforms from its
# own address under /media, so the domain TikTok verified covers them too.
# The deploy workflow finds this account by its component tag and sets
# MEDIA_STORAGE_CONTAINER_URL, MEDIA_MANAGED_IDENTITY_CLIENT_ID and
# MEDIA_PUBLIC_BASE_URL on the web app.

resource "azurerm_storage_account" "media" {
  name                            = substr(replace("${local.base}media", "-", ""), 0, 24)
  resource_group_name             = azurerm_resource_group.this.name
  location                        = azurerm_resource_group.this.location
  account_kind                    = "StorageV2"
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  min_tls_version                 = "TLS1_2"
  https_traffic_only_enabled      = true
  shared_access_key_enabled       = false
  default_to_oauth_authentication = true
  allow_nested_items_to_be_public = false
  public_network_access_enabled   = true
  tags                            = merge(local.tags, { component = "media" })
}

resource "azurerm_storage_container" "media" {
  name                  = "media"
  storage_account_id    = azurerm_storage_account.media.id
  container_access_type = "private"
}

resource "azurerm_role_assignment" "web_identity_media_blob_contributor" {
  scope                = azurerm_storage_account.media.id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = azurerm_user_assigned_identity.web_key_vault.principal_id
}

# ── PostgreSQL (application database) ──────────────────────────────────────

resource "random_password" "app_postgresql" {
  length           = 32
  special          = true
  override_special = "_%@"
}

resource "azurerm_postgresql_flexible_server" "app" {
  name                          = "${local.base}-psql"
  resource_group_name           = azurerm_resource_group.this.name
  location                      = azurerm_resource_group.this.location
  version                       = "16"
  administrator_login           = var.app_postgresql_administrator_login
  administrator_password        = random_password.app_postgresql.result
  sku_name                      = "B_Standard_B1ms"
  storage_mb                    = var.app_postgresql_storage_mb
  backup_retention_days         = var.app_postgresql_backup_retention_days
  geo_redundant_backup_enabled  = false
  public_network_access_enabled = true
  auto_grow_enabled             = true
  tags                          = merge(local.tags, { component = "app-postgresql" })

  authentication {
    active_directory_auth_enabled = false
    password_auth_enabled         = true
  }

  lifecycle {
    ignore_changes = [zone]
  }
}

resource "azurerm_postgresql_flexible_server_firewall_rule" "app_allow_azure_services" {
  name             = "AllowAzureServices"
  server_id        = azurerm_postgresql_flexible_server.app.id
  start_ip_address = "0.0.0.0"
  end_ip_address   = "0.0.0.0"
}

resource "azurerm_postgresql_flexible_server_database" "app" {
  name      = var.app_postgresql_database_name
  server_id = azurerm_postgresql_flexible_server.app.id
  charset   = "UTF8"
  collation = "en_US.utf8"
}

resource "azurerm_key_vault_secret" "app_database_url" {
  name             = "omnipost-database-url"
  value_wo         = local.app_postgresql_url
  value_wo_version = local.secret_versions.app_database_url
  key_vault_id     = azurerm_key_vault.this.id
  content_type     = "PostgreSQL connection URL"
  tags             = merge(local.tags, { component = "app-postgresql" })

  depends_on = [
    azurerm_postgresql_flexible_server_database.app,
    azurerm_role_assignment.deployment_key_vault_secrets_officer,
  ]
}

# ── Scheduler processor ────────────────────────────────────────────────────

resource "azurerm_container_app_environment" "this" {
  count = local.scheduler_enabled ? 1 : 0

  name                = "${local.base}-cae"
  resource_group_name = azurerm_resource_group.this.name
  location            = azurerm_resource_group.this.location
  # The workspace has shared-key auth disabled, which the log-analytics
  # destination needs, so logs go through Azure Monitor and the diagnostic
  # setting below.
  logs_destination = "azure-monitor"
  tags             = merge(local.tags, { component = "scheduler" })
}

resource "azurerm_monitor_diagnostic_setting" "scheduler_environment" {
  count = local.scheduler_enabled ? 1 : 0

  name                           = "${local.base}-cae-diagnostics"
  target_resource_id             = azurerm_container_app_environment.this[0].id
  log_analytics_workspace_id     = azurerm_log_analytics_workspace.this.id
  log_analytics_destination_type = "Dedicated"

  enabled_log {
    category_group = "allLogs"
  }
}

# The scheduler job gets its own identity that can read only the cron secret,
# not the database URL or other secrets the Web App identity can read.
resource "azurerm_user_assigned_identity" "scheduler" {
  count = local.scheduler_enabled ? 1 : 0

  name                = "${local.base}-scheduler-id"
  resource_group_name = azurerm_resource_group.this.name
  location            = azurerm_resource_group.this.location
  tags                = merge(local.tags, { component = "scheduler" })
}

resource "azurerm_role_assignment" "scheduler_cron_secret_user" {
  count = local.scheduler_enabled ? 1 : 0

  scope                = azurerm_key_vault_secret.scheduler_cron.resource_versionless_id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.scheduler[0].principal_id
  principal_type       = "ServicePrincipal"
}

resource "random_password" "scheduler_cron" {
  length           = 48
  special          = true
  override_special = "_%@"
}

resource "azurerm_key_vault_secret" "scheduler_cron" {
  name             = "omnipost-scheduler-cron-secret"
  value_wo         = random_password.scheduler_cron.result
  value_wo_version = local.secret_versions.scheduler_cron
  key_vault_id     = azurerm_key_vault.this.id
  content_type     = "Bearer secret for the recurring scheduler processor"
  tags             = merge(local.tags, { component = "scheduler" })

  depends_on = [azurerm_role_assignment.deployment_key_vault_secrets_officer]
}

resource "azurerm_container_app_job" "scheduler" {
  count = local.scheduler_enabled ? 1 : 0

  name                         = "${local.base}-scheduler"
  location                     = azurerm_resource_group.this.location
  resource_group_name          = azurerm_resource_group.this.name
  container_app_environment_id = azurerm_container_app_environment.this[0].id
  replica_timeout_in_seconds   = 60
  replica_retry_limit          = 0
  tags                         = merge(local.tags, { component = "scheduler" })

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.scheduler[0].id]
  }

  secret {
    name                = "cron-secret"
    identity            = azurerm_user_assigned_identity.scheduler[0].id
    key_vault_secret_id = azurerm_key_vault_secret.scheduler_cron.versionless_id
  }

  schedule_trigger_config {
    cron_expression          = "*/2 * * * *"
    parallelism              = 1
    replica_completion_count = 1
  }

  template {
    container {
      name   = "processor"
      image  = "curlimages/curl:8.16.0@sha256:463eaf6072688fe96ac64fa623fe73e1dbe25d8ad6c34404a669ad3ce1f104b6"
      cpu    = 0.25
      memory = "0.5Gi"

      command = ["/bin/sh", "-c"]
      args = [
        "curl --fail --silent --show-error --max-time 50 --output /dev/null --request POST --header \"X-OmniPost-Cron-Secret: $CRON_SECRET\" --header \"User-Agent: omnipost-azure-scheduler/1.0\" \"$PROCESSOR_URL\""
      ]

      # Service-to-service call: stay on the Azure hostname so the scheduler
      # never waits on custom-domain DNS or its managed certificate.
      env {
        name  = "PROCESSOR_URL"
        value = "https://${azurerm_linux_web_app.web.default_hostname}/api/scheduler/process"
      }

      env {
        name        = "CRON_SECRET"
        secret_name = "cron-secret"
      }
    }
  }

  depends_on = [azurerm_role_assignment.scheduler_cron_secret_user]
}
