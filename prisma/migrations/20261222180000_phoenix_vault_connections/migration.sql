-- phoenix-vault holds the platform tokens of accounts connected through it.
-- OmniPost keeps only the vault's opaque connection id and, for Facebook and
-- Instagram, the target (Page or Instagram account) it posts to. Both are NULL
-- for accounts whose token OmniPost still holds itself.
ALTER TABLE "PlatformAccount" ADD COLUMN "vaultConnectionId" TEXT;
ALTER TABLE "PlatformAccount" ADD COLUMN "vaultTargetId" TEXT;

-- The person's Mystira Identity sign-in, encrypted, so a scheduled post can prove
-- to the vault whose account it is for while the person is away.
CREATE TABLE "IdentitySession" (
    "userId" TEXT NOT NULL,
    "encryptedRefreshToken" TEXT NOT NULL,
    "encryptedAccessToken" TEXT NOT NULL,
    "accessExpiresAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "renewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "IdentitySession_pkey" PRIMARY KEY ("userId")
);

CREATE INDEX "IdentitySession_status_renewedAt_idx"
    ON "IdentitySession"("status", "renewedAt");

ALTER TABLE "IdentitySession"
    ADD CONSTRAINT "IdentitySession_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- phoenix-vault ties connections to one Identity person, so an account keeps one
-- sign-in per provider. Until now a sign-in was only ever added with a new account.
CREATE UNIQUE INDEX "ExternalIdentity_userId_provider_key"
    ON "ExternalIdentity"("userId", "provider");
