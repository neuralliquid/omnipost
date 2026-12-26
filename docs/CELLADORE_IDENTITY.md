# Moving sign-in to Celladore Identity

Celladore Identity (`celladore/celladore-identity`) will be the authority for new OmniPost accounts. Its intended issuer is `https://identity.celladoresystems.com/`. **It isn't deployed yet, so OmniPost keeps using Mystira Identity (`https://identity.mystira.app`) and nothing here is switched on.**

`https://id.celladoresystems.com` is an extra address of Mystira Identity. It is not the new issuer, and OmniPost refuses it as one.

## Two separate cutovers

|                 | Identity cutover                                | Vault cutover                                                                                                           |
| --------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| What moves      | Who signs people in, and who opens new accounts | Where clients' platform tokens live, and whose sign-ins the vault accepts                                               |
| Today           | Mystira Identity                                | The code has moved to `celladore/celladore-vault`. The running service and its data are still in Mystira's subscription |
| OmniPost switch | `CELLADORE_IDENTITY_MODE`                       | `CELLADORE_PHOENIX_VAULT_URL`, `_AUDIENCE` and `_IDENTITY_PROVIDER`                                                     |
| Status          | Pending                                         | Pending                                                                                                                 |

They can happen on different days. Until the vault moves, it accepts only Mystira Identity sign-ins, so someone who signs in with Celladore Identity is still sent to Mystira Identity when they connect Facebook, Instagram or LinkedIn through the vault.

## Settings

| App setting                        | Set from                                            | Meaning                                                            |
| ---------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------ |
| `CELLADORE_IDENTITY_MODE`          | Repository variable, same name. Default `off`       | `off`, `link` or `signup`                                          |
| `CELLADORE_IDENTITY_ISSUER_URL`    | Repository variable, same name. No default          | The issuer                                                         |
| `CELLADORE_IDENTITY_CLIENT_ID`     | Repository variable, same name. No default          | OmniPost's client there                                            |
| `CELLADORE_IDENTITY_CLIENT_SECRET` | Key Vault secret `CELLADORE-IDENTITY-CLIENT-SECRET` | A new secret. OmniPost refuses the one from Mystira Identity       |
| `PHOENIX_VAULT_IDENTITY_PROVIDER`  | `CELLADORE_PHOENIX_VAULT_IDENTITY_PROVIDER`         | `celladore` once the vault trusts it. Empty means Mystira Identity |

- **`off`:** Celladore Identity isn't offered anywhere.
- **`link`:** Settings lets someone who is signed in add their Celladore sign-in, and they can use it from then on. New accounts still open as they do today.
- **`signup`:** new accounts open only with Celladore Identity. Password registration and first-time Mystira sign-ins are refused. Everyone who already has an account keeps signing in as before.

The callback address follows from the provider: `https://omnipost.celladoresystems.com/api/auth/callback/celladore`. The sign-out address is `https://omnipost.celladoresystems.com`, without a slash. Both must be registered on the client exactly.

## What OmniPost checks

- The issuer in the discovery document is the configured one, and it publishes a usable signing key. Until then the button doesn't appear, and the deploy stops if the mode is `link` or `signup`.
- Every ID token's signature, issuer, audience, expiry and nonce.
- Whether the email is verified. An unverified one is ignored.

Sign-ins through Mystira Identity work exactly as before.

## People who already have an account

Their Mystira subject stays as it is. Linking adds a second row for the Celladore subject, and only this way:

1. The person is signed in to OmniPost and presses **Link** in Settings.
2. Celladore Identity asks them to sign in, even if it already knows them.
3. OmniPost checks the signed token and adds it to the account that asked.

Nothing is matched by email. A sign-in that belongs to another account is refused, and so is a second Celladore sign-in on the same account.

Link existing people before moving to `signup`. Someone who hasn't linked, and whose Celladore email differs from their OmniPost one, would get a new, empty account.

## Before the Identity cutover

- [ ] `https://identity.celladoresystems.com/` serves discovery with that issuer, and its JWKS has a key.
- [ ] OmniPost's client is registered there, with the callback and sign-out addresses above.
- [ ] Its new secret is in `cel-prod-omnipost-kv`.
- [ ] Mode `link` is deployed, and a test account can link, sign in with both, and sign out.
- [ ] Existing people have linked, or know that they need to.
- [ ] Someone approved the move to `signup`.

To go back, set the mode to `off` and deploy. Accounts opened with Celladore Identity alone can't sign in while it is off, so going back from `signup` needs a plan for them.

## Before the vault cutover

The vault can move first and keep checking people with Mystira Identity until Celladore Identity is live.

- [ ] The new vault runs, with its own database and keys.
- [ ] OmniPost's web identity is allowed to call it.
- [ ] A test account has connected, posted and disconnected through it.

Then change `CELLADORE_PHOENIX_VAULT_URL` and deploy. Connections made in the old vault don't exist in the new one, so anyone who had connected reconnects.

## When the vault moves to Celladore Identity

- [ ] Celladore Identity registers the resource `https://vault.celladoresystems.com/`. **The slash matters:** without it every sign-in fails with `invalid_target`.
- [ ] The vault introspects tokens there, and accepts OmniPost's client from there.
- [ ] The Identity cutover has reached at least `link`.

Then set `CELLADORE_PHOENIX_VAULT_IDENTITY_PROVIDER` to `celladore` at the same time as the vault changes, and deploy. The sign-ins kept for scheduled posts stop counting, and their tokens are never sent to the new provider. Each person signs in again and reconnects their platforms, because the vault ties a connection to one Identity subject. Schedule their posts again afterwards.
