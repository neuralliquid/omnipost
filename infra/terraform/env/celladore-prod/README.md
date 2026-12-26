# OmniPost on celladore-sub

This stack runs OmniPost on the replacement Celladore subscription
(`celladore-sub`, `9703d718-09b0-42ce-8e80-5534ba074514`), alongside Mill and
the other Celladore products. It replaces the NeuralLiquid runtime described
by `../dev`, whose Azure resources have been deleted.

All Azure steps run through `.github/workflows/deploy-celladore.yml` by manual
dispatch. Merging this stack changes nothing in Azure.

## What it creates

All in `southafricanorth` (celladore-sub refuses new resources in
`westeurope`), resource group `cel-prod-omnipost-rg`:

- App Service plan `cel-prod-omnipost-asp` (Linux B1) and Web App
  `cel-prod-omnipost-web`
- Log Analytics, Application Insights and the same three metric alerts as dev
- Key Vault `cel-prod-omnipost-kv` (RBAC) with generated secrets:
  `omnipost-database-url`, `omnipost-jwt-secret`,
  `omnipost-platform-token-encryption-key`, `omnipost-scheduler-cron-secret`
- PostgreSQL Flexible Server `cel-prod-omnipost-psql` (B1ms, v16), database
  `omnipost_app`. It starts empty; no data is copied from NeuralLiquid.
- Container Apps environment and scheduler job (every two minutes), with its own
  identity that can read only the cron secret. It calls the Web App's Azure
  hostname, so it never depends on the custom domain or its certificate.
- Optional: custom hostname, managed certificate and SNI binding, behind
  `enable_custom_hostname`

Differences from `../dev`: no product-owned Sluice/LiteLLM gateway or its
database (OmniPost uses Celladore's shared gateway at
`https://litellm.sluice.celladoresystems.com`), and `JWT_SECRET`,
`CRON_SECRET` and the scheduler identity are set by Terraform instead of by
hand.

## One-time setup (Azure and GitHub, by someone with celladore-sub access)

1. **Deployment identity.** Create (or reuse) an Entra app registration for
   OmniPost deploys, with a federated credential for this repository's
   `main` branch (`repo:neuralliquid/omnipost:ref:refs/heads/main`; use the
   ID-based subject if the org enforces it). Don't tie it to a GitHub
   environment: private repositories on GitHub Free ignore those. Grant it on
   celladore-sub:
   - `Contributor` and `Role Based Access Control Administrator` (the stack
     creates Key Vault role assignments), scoped to the subscription or to a
     pre-created `cel-prod-omnipost-rg`. If you pre-create the group, set the
     repository variable `CELLADORE_IMPORT_RESOURCE_GROUP` to `true` so the
     workflow imports it into state before the first plan.
   - `Storage Blob Data Contributor` scoped to OmniPost's own state container,
     not the whole account, so this identity cannot read or change other
     products' state
2. **Terraform state.** Pick the celladore-sub state storage account and
   a container just for OmniPost. A container in the shared Celladore account
   works, as long as the role above is scoped to that container. The state key
   is `omnipost-prod.terraform.tfstate`.
3. **GitHub.** In `neuralliquid/omnipost`:
   - repository secrets `CELLADORE_AZURE_CLIENT_ID`,
     `CELLADORE_AZURE_TENANT_ID`
   - repository variables `CELLADORE_DEPLOYMENT_PRINCIPAL_OBJECT_ID` (object ID of the
     identity above, not its client ID), optionally
     `CELLADORE_OPERATOR_PRINCIPAL_OBJECT_ID`, and
     `CELLADORE_TF_STATE_RESOURCE_GROUP`,
     `CELLADORE_TF_STATE_STORAGE_ACCOUNT`, `CELLADORE_TF_STATE_CONTAINER`
   - optional variable `CELLADORE_PUBLIC_SITE_URL`: the public URL baked into
     the build for the sitemap, robots and OAuth callbacks. It defaults to
     `https://omnipost.celladoresystems.com`

## Rollout

1. Dispatch the workflow with `action=plan` and review the plan.
2. Dispatch with `action=apply`. This creates billed resources.
3. Add the integration secrets to `cel-prod-omnipost-kv` as needed:
   - `omnipost-sluice-api-key`: OmniPost's virtual key on Celladore Sluice
   - `X-CLIENT-ID`, `X-CLIENT-SECRET`: X OAuth app
   - `MYSTIRA-IDENTITY-CLIENT-SECRET`: Mystira Identity client
     `neuralliquid-omnipost-web`. When it is present, the deploy also sets
     `MYSTIRA_IDENTITY_ENABLED`, `MYSTIRA_IDENTITY_ISSUER_URL` (default
     `https://identity.mystira.app`, override with the repo variable
     `CELLADORE_MYSTIRA_IDENTITY_ISSUER_URL`), `MYSTIRA_IDENTITY_CLIENT_ID` and
     `MYSTIRA_IDENTITY_PROVIDER_ID`. Deploy only after that client exists in
     production Identity, or sign-in will fail.
   - `CELLADORE-IDENTITY-CLIENT-SECRET`: only when moving to Celladore
     Identity, which isn't deployed yet. See `docs/CELLADORE_IDENTITY.md`
4. Dispatch with `action=deploy`. It builds, runs Prisma migrations against the
   new database, deploys, and only passes when
   `https://cel-prod-omnipost-web.azurewebsites.net/api/health` reports this
   run's commit and `environment: celladore-prod`. When `PUBLIC_SITE_URL` is
   not the Azure hostname, it also checks that the public origin serves the
   same build over HTTPS, so run this after step 6 once the hostname is bound.
5. **DNS.** In `celladore/celladore-org` `infrastructure/dns`, add
   `omnipost` CNAME → the Web App default hostname, and `asuid.omnipost` TXT →
   `az webapp show -g cel-prod-omnipost-rg -n cel-prod-omnipost-web --query customDomainVerificationId -o tsv`.
   Apply it and confirm both resolve. **Done 2026-12-17** (celladore-org#65).
6. `enable_custom_hostname` now defaults to `true`: plan and apply again to
   bind the hostname and its managed certificate, which can take several
   minutes. The build's public URL already defaults to
   `https://omnipost.celladoresystems.com`.
7. Add `https://omnipost.celladoresystems.com/...` callbacks to the X OAuth app
   and the Mystira Identity client, then deploy again so the build and
   `X_OAUTH_REDIRECT_URI` pick up the new hostname. Starting X linking from the
   Azure hostname sends the browser to the custom hostname first, because the
   flow cookie only works on the callback's own host.
