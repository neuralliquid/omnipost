terraform {
  required_version = ">= 1.11.0" # write-only Key Vault secret values (value_wo)

  # Backend values (subscription, resource group, storage account, container,
  # key) are supplied at init time with -backend-config, from the GitHub
  # repository variables listed in this stack's README. Nothing about the
  # celladore-sub state account is hardcoded here, so the stack can be
  # validated in CI with `terraform init -backend=false`.
  backend "azurerm" {}

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.7"
    }
  }
}

# The subscription is pinned explicitly (and validated in variables.tf) rather
# than inherited from the Azure CLI's active account, so a plan or apply can
# never land on NeuralLiquid's bb4e3882 subscription by accident.
provider "azurerm" {
  features {}
  subscription_id     = var.subscription_id
  storage_use_azuread = true
}
