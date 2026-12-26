-- Which identity provider issued the kept sign-in. phoenix-vault trusts one provider
-- at a time, and a token must never be sent to a provider that didn't issue it.
-- Every sign-in kept so far came from Mystira Identity.
ALTER TABLE "IdentitySession" ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'mystira';
