# Connections through phoenix-vault

phoenix-vault (now `celladore/celladore-vault`, ADR-0002) keeps clients' platform tokens and makes the platform calls itself. When a platform uses it, OmniPost never sees that platform's token. It stores only the vault's connection id.

The running service hasn't moved with the code. That cutover, and the one to Celladore Identity, are in [CELLADORE_IDENTITY.md](CELLADORE_IDENTITY.md).

It is off by default. Until it is switched on, OmniPost connects accounts and stores their tokens itself, as before.

## Settings

| Setting                            | Repository variable                 | Meaning                                                                                                           |
| ---------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `PHOENIX_VAULT_URL`                | `CELLADORE_PHOENIX_VAULT_URL`       | The vault API's address                                                                                           |
| `PHOENIX_VAULT_AUDIENCE`           | `CELLADORE_PHOENIX_VAULT_AUDIENCE`  | The vault API registration's audience, for the web app's managed identity token                                   |
| `PHOENIX_VAULT_PROVIDERS`          | `CELLADORE_PHOENIX_VAULT_PROVIDERS` | Comma list of `linkedin`, `meta`, `x`, `tiktok`. Only these connect through the vault                             |
| `PHOENIX_VAULT_IDENTITY_CLIENT_ID` | set by the deploy                   | The web app's user-assigned identity                                                                              |
| `PHOENIX_VAULT_IDENTITY_RESOURCE`  | none                                | The resource a person's Identity token is bound to. Default `https://vault.celladoresystems.com/`, with the slash |

None of these is a secret.

`linkedin` covers profile posting only. The vault fills in the person as the author of a LinkedIn post, so it can't post as a company Page yet. OmniPost keeps Page connections itself, encrypted like the others, whatever this list says.

## How it works

- **Sign-in:** while any platform uses the vault, Mystira Identity sign-in also asks for a token bound to the vault and a refresh token. Both are stored encrypted (`IdentitySession`). Someone who signs in with an OmniPost password is sent to Identity the first time they press Connect, and that sign-in is added to the account they are using. One account keeps one Identity sign-in.
- **Connect:** the vault makes the platform's login address and checks the result. The callback addresses stay the same, so the developer apps need no change.
- **Posting:** `lib/vault/fetch.ts` turns each platform request into one of the vault's named operations. The publishing code is the same either way.
- **Scheduled posts:** Identity's refresh tokens last seven days, so the scheduler renews idle sign-ins daily. If Identity ends a sign-in, the post fails with a message asking the person to sign in again.
- **Lost answers:** if a post may have gone out but no answer came back, it is not retried.

## Moving over

1. Set the three variables and deploy. Accounts that are already connected keep working with OmniPost's own tokens.
2. Each person signs in again and presses Connect for each platform.
3. Schedule again any post that was scheduled before the reconnect. Scheduled posts are bound to the account they were approved for, and the vault gives that account a new id.

## Switching it off

- **Stop new connections:** empty the provider list and deploy, keeping the address and audience. Accounts already in the vault keep posting, and people can still disconnect them.
- **Leave the vault:** have each person disconnect first, then clear the address and audience. While they are cleared, a vault-held account can't post, and Disconnect says it couldn't be done. Going back to an OmniPost version from before the vault needs the same, because that version would call such an account disconnected without telling the vault.

Set the address and audience only once Mystira Identity accepts the vault as a resource. From then on every sign-in asks for it.
