# Authentication

Signing in to the NPMpro web UI: passwords, two-factor authentication and OIDC. To put a login in front of your own services, see [Forward authentication](Forward-Authentication).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/login-dark.png">
  <img alt="The sign-in page" src="images/login-light.png" width="720">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/phone-login-dark.png">
  <img alt="The sign-in page on a phone" src="images/phone-login-light.png" width="260">
</picture>

## Passwords and two-factor authentication

Every user signs in with an email address, or a [username](#usernames) if they have one, and a password. Two-factor authentication (TOTP, with one-time backup codes) is turned on per account in the user menu (Account window, **MFA** part).

### Usernames

A username is an extra beside the email address, which stays required and always works for signing in. **Forgot password?** and `password-reset.js` need the email address; a username does not work there.

- It has 2 to 32 characters: the letters a to z, digits, dots, dashes and underscores. The first and the last are a letter or digit. Upper case is accepted and saved in lower case, and signing in ignores the case.
- A name with an `@` is read as an email address, anything else as a username. An old account whose stored address has no `@` cannot sign in with it: an administrator corrects the address in Settings, Users.
- No two users can have the same one, disabled users included.
- Everyone sets, changes or removes their own in the user menu (Account window, **Profile** part). Administrators do it for others in Settings, Users. An empty field means no username.
- A changed username does not end the user's sessions. The change is in the audit log.
- Under an empty username field NPMpro offers the part of the email address before the `@`, when it is a valid username. Administrators are not offered a name that is in use; for other users the save refuses it.

## If you are locked out

Reset the password or turn off two-factor authentication from the command line:

```bash
docker exec -it npmpro password-reset.js USER_EMAIL [--disable-mfa]
```

- The new password (8 to 255 characters) is read from stdin. Leave it empty to keep the current one.
- `--disable-mfa` turns off two-factor authentication and deletes the backup codes of the user.
- A new password ends the user's sessions and voids reset links that are still out.
- It changes the database NPMpro uses: the MySQL, MariaDB or PostgreSQL server of the `DB_*` variables, the connection a [database move](Database) saved, or the default SQLite file. It reads the same environment as NPMpro (`/data/.env`, `_FILE` secrets, the instance key) and names the engine in its answer, for example `Password for user a@b.c has been reset (PostgreSQL).`
- If OIDC turned password sign-in off, turn it back on first, see [OIDC login](#oidc-login).

## Password reset by mail

A user who forgot the password can set a new one from a link sent by mail. It is off by default, because whoever controls a user's mailbox can take over the account. Settings, Authentication, **Allow password reset by mail** turns it on; `PASSWORD_RESET=true` or `false` sets it from the environment and locks the switch.

It is offered only when all of these are true:
- Mail is set up under Settings, Notifications (see [Notifications](Notifications)).
- A public URL is set there (or with `PUBLIC_URL`): an `https://` address with no path, the link is built from it.
- The switch is on.
- Password sign-in is not turned off by OIDC (see [OIDC login](#oidc-login)).

Then the sign-in page shows **Forgot password?**. The answer is always the same, so it does not reveal which addresses have accounts (see [Security](Security-Feature-notes#password-reset-by-mail)).

What the user sees:
- The mail holds a link to `/reset-password`. It works once and for 30 minutes.
- After a reset every session is signed out. Two-factor sign-in stays, and API tokens keep working.
- A mail "Your NPMpro password was reset" goes out after every reset made with the link. If you did not ask for the reset, sign in as an administrator, revoke the API tokens and change the password.
- Every user can reset by mail, administrators included. A user without a password (OIDC only) and a disabled user get no mail.

Security details:
- The token is in the part of the link after `#`, so it is not sent to the server with the page address or written to the logs. Only a hash is stored.
- A newer request, a password change, a change of the email address, disabling the user or turning the reset off voids an older link.
- Limits: 5 requests per 15 minutes from one IP address (an IPv6 address counts per /48) and at most 3 mails per hour to one address. A request over the IP limit gets 429 (Too many requests), the same for every address. A request over the address limit gets the usual answer and no mail.
- If the mail cannot be sent, the user sees the same answer and the audit log gets a line.

## OIDC login

Administrators set up OIDC under Settings, Authentication: enter the issuer URL, client ID, client secret and redirect domain, register the shown callback URL at your provider, then enable it. The sign-in page then shows a button with the name, colour and icon you choose.
- Start the OIDC sign-in on the Redirect domain. When it is opened on another address, NPMpro sends the browser there first.
- Each `OIDC_*` variable overrides its field, which then shows "Set by environment" (list: [Configuration](Configuration-Settings-table)). With all four connection variables set, OIDC is active without enabling it in the UI. The client ID and secret can come from files, see [Secrets from files](Configuration-Secrets-from-files#secrets-from-files).
- Scopes default to `openid email profile`. A provider that allows fewer may need `openid email`.
- Disable password login: only OIDC can then sign in. Turn it on from a session that signed in with OIDC. A session that signed in with a password cannot save a change that would switch it on in effect (for example enabling OIDC while it is still set).
- To undo it, set `OIDC_DISABLE_PASSWORD=false` and recreate the container (`docker compose up -d`).
- Require a verified email (default on) refuses unverified addresses. authentik reports every address as unverified by default (since 2025.10). Turn the option off only if you control the addresses there, because the first sign-in finds the account by its email address. Otherwise [verify them in authentik](https://docs.goauthentik.io/add-secure-apps/providers/oauth2/verify-email-address/).
- Skip two-factor after OIDC (default off) trusts the provider's multi-factor check.
- Create users on their first sign-in (default off): a person without an account gets one with the default permissions on the page. The provider's username (`preferred_username`) becomes the [username](#usernames) when it is valid and free; otherwise the user has none. A sign-in never changes an existing username. Allowed email domains limit this (comma separated, empty allows any; dotted host names such as `example.com`). Enabled users can always sign in. New users are never administrators; the default permissions must keep access lists visible while proxy hosts are, and certificates visible while any host type is.
- Warning: with an empty domain list and Require a verified email off, anyone your provider authenticates gets an account, under any address they can set there.
- Button icon: a built-in icon, an uploaded file or one downloaded from a URL. PNG, JPEG, WebP and SVG are accepted, up to 256 KB. An SVG with scripts, event handlers or references to other files is refused.

### Linked identities

The first OIDC sign-in of a user links the account to the provider's identity (issuer and subject). With two-factor authentication the link is made once the code is verified; a mismatching identity is refused before the code is asked for.
- A later sign-in for the same email address with another identity at the same provider is refused (`identity_mismatch`), and so is an identity that is already linked to another user. The audit log shows the refusal. An administrator fixes it with **Unlink OIDC** (row menu, or the **Sign-in** part of Edit under Settings, Users). The next sign-in links the account again.
- Another issuer URL links each user to the new provider at their next sign-in. A changed email address keeps the link.
- A backup merge clears the links of the users it adds or replaces; they link again at their next OIDC sign-in.

## If sign-in fails

The sign-in page shows an error code when OIDC sign-in fails.

| Code | Meaning | What to do |
|---|---|---|
| `not_configured` | OIDC is not fully set up or not enabled | Complete and enable it under Settings, Authentication |
| `provider_error` | the provider returned an error or could not be reached | Check the issuer URL, the client secret and that the callback URL shown in Settings, Authentication is registered at the provider; `docker logs npmpro` names the cause |
| `no_email` | the provider sent no email address | Allow the `email` scope and give the account an address at the provider |
| `email_not_verified` | the provider has not verified the address and Require a verified email is on | Verify the address at the provider, or turn the option off (see [OIDC login](#oidc-login)) |
| `no_user` | no account with this email, and Create users on their first sign-in is off | Create the user, or turn the option on |
| `domain_not_allowed` | the email domain is not in the allowed domains | Add the domain to Allowed email domains |
| `user_disabled` | the account is disabled | Enable the user under Settings, Users |
| `identity_mismatch` | the account is linked to another identity at the provider | Unlink it, see [Linked identities](#linked-identities) |
| `maintenance` | a database move is running, new accounts cannot be created | Try again when the move is done |
| `wrong_address` | the sign-in started on another address than the Redirect domain, or took too long and its cookie expired | Open NPMpro on the Redirect domain and sign in again |

If the issuer uses a self-signed certificate, `NODE_TLS_REJECT_UNAUTHORIZED=0` turns off certificate checks for every request of the backend, so use it only as a last resort.

## Scripts and AI assistants

Scripts and AI assistants use an API token, sent as `Authorization: Bearer`. It keeps working with OIDC-only sign-in and with MFA, has its own expiry and can be revoked at any time. See [API tokens and MCP](API-tokens-and-MCP).

## Icon credits

The provider logos come from [Simple Icons](https://simpleicons.org) (CC0), except the following. The [Authelia logo](https://www.authelia.com/reference/guides/branding) is licensed under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0). Keycloak is a trademark of The Linux Foundation, see its [trademark usage](https://www.linuxfoundation.org/legal/trademark-usage) page. All logos are trademarks of their respective owners; their use does not imply endorsement.
