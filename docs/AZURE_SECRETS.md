# Azure App Settings Configuration Guide

This document explains how to configure environment variables and secrets for the Azure App Service deployment.

## Overview

The application requires several environment variables and secrets to function properly. These are configured as **Azure App Settings** in the App Service, which become environment variables at runtime.

## Required Secrets

### 🔐 Critical (Required for Core Functionality)

#### JWT_SECRET

- **Purpose:** Signs and verifies JWT authentication tokens
- **Type:** Random string (min 32 characters)
- **How to Generate:**
  ```bash
  # Generate a secure random string
  openssl rand -base64 32
  ```
- **How to Set:**
  ```bash
  az webapp config appsettings set \
    --name nl-dev-omnipost-web \
    --resource-group nl-dev-omnipost-rg \
    --settings JWT_SECRET="your-generated-secret-here"
  ```

## Optional Integration Secrets

Configure these only if you're using the respective integrations:

### Airtable (Content Storage)

```bash
az webapp config appsettings set \
  --name nl-dev-omnipost-web \
  --resource-group nl-dev-omnipost-rg \
  --settings \
    AIRTABLE_API_KEY="your-api-key" \
    AIRTABLE_BASE_ID="your-base-id" \
    AIRTABLE_TABLE_NAME="your-table-name"
```

### Hugging Face (AI Image Generation)

```bash
az webapp config appsettings set \
  --name nl-dev-omnipost-web \
  --resource-group nl-dev-omnipost-rg \
  --settings HUGGING_FACE_API_KEY="your-api-key"
```

### Email (Gmail SMTP)

```bash
az webapp config appsettings set \
  --name nl-dev-omnipost-web \
  --resource-group nl-dev-omnipost-rg \
  --settings \
    EMAIL_USER="your-email@gmail.com" \
    GMAIL_CLIENT_ID="your-client-id" \
    GMAIL_CLIENT_SECRET="your-client-secret" \
    GMAIL_REFRESH_TOKEN="your-refresh-token"
```

### Slack Notifications

```bash
az webapp config appsettings set \
  --name nl-dev-omnipost-web \
  --resource-group nl-dev-omnipost-rg \
  --settings SLACK_TOKEN="xoxb-your-slack-bot-token"
```

### Twilio (SMS Notifications)

```bash
az webapp config appsettings set \
  --name nl-dev-omnipost-web \
  --resource-group nl-dev-omnipost-rg \
  --settings \
    TWILIO_ACCOUNT_SID="your-account-sid" \
    TWILIO_AUTH_TOKEN="your-auth-token" \
    TWILIO_PHONE_NUMBER="+1234567890"
```

### Social Media Platform APIs

```bash
# Facebook Pages and Instagram (one Meta app; each member connects in Settings)
az webapp config appsettings set \
  --name nl-dev-omnipost-web \
  --resource-group nl-dev-omnipost-rg \
  --settings \
    META_APP_ID="your-meta-app-id" \
    META_APP_SECRET="your-meta-app-secret" \
    META_OAUTH_REDIRECT_URI="https://your-host/api/platforms/meta/callback" \
    META_APP_REVIEW_APPROVED="false"

# TikTok Content Posting API (posts stay private until TikTok audits the app)
az webapp config appsettings set \
  --name nl-dev-omnipost-web \
  --resource-group nl-dev-omnipost-rg \
  --settings \
    TIKTOK_CLIENT_KEY="your-tiktok-client-key" \
    TIKTOK_CLIENT_SECRET="your-tiktok-client-secret" \
    TIKTOK_OAUTH_REDIRECT_URI="https://your-host/api/platforms/tiktok/callback" \
    TIKTOK_APP_AUDITED="false" \
    TIKTOK_MEDIA_DOMAIN_VERIFIED="false"

# Media uploads for Instagram and TikTok. On the Celladore deploy, Terraform
# creates a private container the web app's identity can write to, and the
# deploy sets MEDIA_STORAGE_CONTAINER_URL, MEDIA_MANAGED_IDENTITY_CLIENT_ID and
# MEDIA_PUBLIC_BASE_URL=https://<host>/media itself. Elsewhere, a Create-only
# container SAS with a public container works too:
az webapp config appsettings set \
  --name nl-dev-omnipost-web \
  --resource-group nl-dev-omnipost-rg \
  --settings \
    AZURE_MEDIA_CONTAINER_SAS_URL="https://account.blob.core.windows.net/media?sv=...&sig=..." \
    MEDIA_PUBLIC_BASE_URL="https://account.blob.core.windows.net/media"

# LinkedIn, Meta (Facebook + Instagram) and TikTok connect through OAuth.
# Add each app's values through the approved Key Vault interface:
#
#   LINKEDIN-CLIENT-ID, LINKEDIN-CLIENT-SECRET
#   LINKEDIN-PAGES-CLIENT-ID, LINKEDIN-PAGES-CLIENT-SECRET (see LINKEDIN_PAGES.md)
#   META-APP-ID, META-APP-SECRET
#   TIKTOK-CLIENT-KEY, TIKTOK-CLIENT-SECRET
#
# The Celladore deploy workflow wires each pair as Key Vault references
# (LINKEDIN_CLIENT_ID/SECRET, META_APP_ID/SECRET, TIKTOK_CLIENT_KEY/SECRET)
# only when both secrets of the pair exist, and sets the matching
# *_OAUTH_REDIRECT_URI to https://<public host>/api/platforms/<platform>/callback.
# LINKEDIN_API_KEY is no longer read.

# Twitter/X OAuth application (Gate 3 C1)
# Add both values through the approved Key Vault interface. Do not paste them
# into a shell command, repository file, Terraform variable, or support chat.
#
#   X-CLIENT-ID
#   X-CLIENT-SECRET
#
# The Azure Web App deployment workflow verifies that both secrets exist and
# configures versionless Key Vault references for X_CLIENT_ID and
# X_CLIENT_SECRET. It also sets the public X_OAUTH_REDIRECT_URI. The workflow
# discards the Azure CLI settings response so existing app settings are not
# printed to Actions logs.
#
# If direct Key Vault entry is unavailable, temporarily create repository
# secrets X_CLIENT_ID_BOOTSTRAP and X_CLIENT_SECRET_BOOTSTRAP, run the manual
# Bootstrap X OAuth Secrets workflow with confirmation IMPORT, verify the run,
# and delete both repository secrets immediately afterward. The workflow uses
# OIDC and file-based Azure CLI input so values do not appear in command lines.
```

Register the callback URI as an exact match in the X Developer Console. OmniPost
requests `tweet.read`, `tweet.write`, `users.read`, and `offline.access` through
Authorization Code with S256 PKCE. The Terraform environment generates
`omnipost-platform-token-encryption-key` and supplies it to App Service as the
custom `PLATFORM_TOKEN_ENCRYPTION_KEY` connection string; do not copy that value
into app settings or logs.

`TWITTER_ACCESS_TOKEN` remains a legacy staffed-smoke fallback until Gate 3 C2
wires the scheduler to per-account credentials. It must be a user-context token;
an app-only bearer token is insufficient. Follow
[X_CAMPAIGN_GO_LIVE.md](runbooks/X_CAMPAIGN_GO_LIVE.md) for the controlled smoke
post and rollback procedure.

### Sluice AI Gateway

The Sluice gateway is deployed as an Azure Container App. ACA hostnames include a
managed-environment hash that is allocated at deploy time and cannot be predicted
statically — fetch the FQDN after the gateway is deployed:

```bash
# Look up the actual FQDN after deploy (replace <rg> with your resource group)
SLUICE_GATEWAY_URL="https://$(az containerapp show \
  -n nl-dev-omnipost-sluice \
  -g nl-dev-omnipost-rg \
  --query properties.configuration.ingress.fqdn -o tsv)"

# Then apply it to the app settings
az webapp config appsettings set \
  --name nl-dev-omnipost-web \
  --resource-group nl-dev-omnipost-rg \
  --settings \
    SLUICE_GATEWAY_URL="$SLUICE_GATEWAY_URL" \
    SLUICE_API_KEY="your-gateway-api-key"
```

> **Note:** The Sluice gateway is opt-in via the `aiGateway` feature flag. When enabled, AI requests are routed through the gateway for cost tracking and model abstraction. See `infra/terraform/env/dev` for infrastructure deployment.

## Configuration via Azure Portal

Alternatively, you can configure these via the Azure Portal:

1. Navigate to your App Service: `nl-dev-omnipost-web`
2. Go to **Settings** → **Configuration**
3. Click **+ New application setting**
4. Add each setting with its value
5. Click **Save** and restart the app

## Using Azure Key Vault (Recommended for Production)

For production environments, store secrets in Azure Key Vault and reference them in App Settings:

1. **Create secrets in Key Vault:**

   ```bash
   az keyvault secret set \
     --vault-name nl-prod-omnipost-kv \
     --name JWT-SECRET \
     --value "your-secret-value"
   ```

2. **Reference in App Settings:**

   ```bash
   az webapp config appsettings set \
     --name nl-prod-omnipost-web \
     --resource-group nl-prod-omnipost-rg \
     --settings JWT_SECRET="@Microsoft.KeyVault(VaultName=nl-prod-omnipost-kv;SecretName=JWT-SECRET)"
   ```

3. **Grant App Service access to Key Vault:**

   ```bash
   # Enable managed identity
   az webapp identity assign \
     --name nl-prod-omnipost-web \
     --resource-group nl-prod-omnipost-rg

   # Get the principal ID
   PRINCIPAL_ID=$(az webapp identity show \
     --name nl-prod-omnipost-web \
     --resource-group nl-prod-omnipost-rg \
     --query principalId -o tsv)

   # Grant access to Key Vault
   az keyvault set-policy \
     --name nl-prod-omnipost-kv \
     --object-id $PRINCIPAL_ID \
     --secret-permissions get list
   ```

## Verification

After setting secrets, verify they're available:

```bash
# List all app settings
az webapp config appsettings list \
  --name nl-dev-omnipost-web \
  --resource-group nl-dev-omnipost-rg \
  --query "[].{Name:name, Value:value}" \
  --output table

# Test the health endpoint
curl https://nl-dev-omnipost-web.azurewebsites.net/api/health
```

## R13 Live Publish Readiness

Production publishing fails closed: a post only goes out when the platform's app settings are present and the job owner has connected the account in Settings > Platform Connections. The Setup Steps page (`/setup`) shows which settings and connections are still missing. To check the App Service settings:

```bash
az webapp config appsettings list \
  --name nl-dev-omnipost-web \
  --resource-group nl-dev-omnipost-rg \
  --query "[?starts_with(name, 'META_') || starts_with(name, 'TIKTOK_') || starts_with(name, 'LINKEDIN_') || name=='AZURE_MEDIA_CONTAINER_SAS_URL' || name=='MEDIA_PUBLIC_BASE_URL'].name" \
  --output tsv
```

TikTok posts go out as private (only the account owner can see them) until TikTok audits the app and `TIKTOK_APP_AUDITED=true` is set.

## GitHub Secrets for CI/CD

The deployment pipeline needs these secrets configured in GitHub:

1. Go to **GitHub Repository** → **Settings** → **Secrets and variables** → **Actions**
2. Add the following secrets:
   - `AZURE_CREDENTIALS` - Service principal credentials for Azure login
   - `JWT_SECRET` - For running tests in CI (can be a test value)

## Security Best Practices

- ✅ **Never commit secrets to git** - Always use `.env.local` locally
- ✅ **Rotate secrets regularly** - Especially JWT_SECRET and API keys
- ✅ **Use Key Vault for production** - App Settings are fine for dev/staging
- ✅ **Limit access** - Use managed identities and minimal permissions
- ✅ **Monitor access logs** - Review Key Vault audit logs regularly

## Troubleshooting

### "Unauthorized" errors

- Verify JWT_SECRET is set and matches between environments
- Check App Service logs: `az webapp log tail --name <app-name> --resource-group <rg-name>`

### API integration failures

- Verify the specific API key is set (check logs for which integration failed)
- Test the API key directly using curl or Postman
- Ensure the API URL is correct for your region

### Secrets not loading

- Restart the App Service after changing settings
- Check for typos in secret names (they're case-sensitive in code)
- Verify managed identity has Key Vault access (if using Key Vault references)

## Reference

See [`.env.example`](../.env.example) for the complete list of supported environment variables.
