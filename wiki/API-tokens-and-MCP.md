# API tokens and MCP

Scripts and AI assistants use the NPMpro API with an API token instead of a password. A token belongs to one user and
works whether password login is off, OIDC is the only sign-in, or the user has MFA.

| I want to... | Page |
| --- | --- |
| Make a token for a script | [Creating a token](#creating-a-token) |
| Call the API with a token | [Using a token](#using-a-token) |
| Browse every route and try it | [API reference](#api-reference) |
| Connect an AI assistant | [MCP server](MCP-server) |
| See what a token cannot do | [Rules](#rules) |

## Creating a token

Open the user menu (your avatar, top right), choose **Account**, then **API tokens**. The list shows your tokens with
their expiry and last use; **Revoke** on a row stops that token at once.

1. Choose **New token**.
2. **Name** (up to 100 characters) and **Expiry**: **30 days**, **90 days** (the default), **365 days**, **On a date**
   (then **Expiry date**, tomorrow or later) or **No expiry**.
3. **Item Visibility**: **Created Items Only** or **All Items**. **All Items** is offered only when your own visibility
   is all items.
4. **Permissions**: one row per section (proxy hosts, redirection hosts, 404 hosts, streams, access lists and
   certificates) with **Manage**, **View Only** and **Hidden**. **Set all** at the top sets every section at once. A
   level above your own cannot be chosen. Choosing a section turns on what it needs, such as access lists for proxy
   hosts, when your own permissions allow it.
5. **Administrator** (only for administrators): the token acts as an administrator for settings, the audit log,
   backups and monitoring, but never for users or the sign-in settings. It is off by default; keep such a token like
   your password.
6. **Allow delete**: lets the token delete (delete requests, replace restores, the MCP delete tools and four POST
   routes that delete: merging DNS credentials, deleting a DNS credential's challenge records, and removing or leaving
   a Dynamic DNS record at its provider). It is off by default.
7. **Create**. The token is shown once, with the note "Copy your token now": copy the token, or the header with the
   token in it, or choose **Copy the Claude Code command**, which copies the command that adds this instance to Claude
   Code with the new token filled in. Then choose **Done**.

A token cannot create tokens: scripts need a signed-in session for that.

## Using a token

    curl -H "Authorization: Bearer npmpro_..." https://npm.example.com:81/api/nginx/proxy-hosts

- Send the token in the `Authorization` header only, never in the address.
- A request with a token is handled as the token; a session cookie sent with it is ignored. Only a bearer that starts
  with `npmpro_` is a token, so an auth proxy's own `Authorization: Bearer` header is ignored.
- Without the token's Allow delete switch, every DELETE request with the token is refused, and so are the four POST
  routes that delete (DNS credential merge, DNS credential challenges delete, Dynamic DNS record remove-at-provider and
  Dynamic DNS record leave) and a restore that replaces parts of a backup (a merge is allowed).
- Five failed token attempts from one address in five minutes block that address for the rest of the five minutes.

For an AI assistant, see the [MCP server](MCP-server) page.

## Administrators: Settings, API access

Administrators see every API token of every user in Settings, **API access** (under Administration): owner,
permissions, expiry, last use and creation date. **Revoke** stops any token at once, including another user's.
Administrators cannot create or edit a token for someone else. The **API documentation** card opens the API reference
and shows the authentication header.

## API reference

The API reference is at `https://<admin address>/api-reference` (signed in; `/api/docs` leads there too), and opens
from the Account window and from Settings, API access. It lists the groups and routes with a search (press `/`), shows
what each route needs, its parameters and answers, and gives the request as curl, Node or Python. **Try it** runs the
request on this instance as you; to run it as a token, choose **Use a token** at the top and paste it (kept only until
you reload). Every route has its own link, for example `/api-reference#proxy-hosts/post-nginx-proxy-hosts`.

## What a token reads

A token reads settings without the personal values and account ids, so a script or an assistant never sees them.
Secrets are never returned to anyone.

- **Settings.** In the answers of Settings, OIDC (client id), Email (username, from address, from name, reply to),
  Notifications (alert addresses), GeoIP (account id) and ACME (the account email, also in the accounts list) these
  values are `null` and `token_hidden` lists the names that were present. `GET /api/settings` adds `token_hidden`
  only to a row that had a hidden field. A session gets every value and no `token_hidden`.
- **Environment page.** A variable that holds an email address, a username or an id (`INITIAL_ADMIN_EMAIL`,
  `INITIAL_ADMIN_USERNAME`) is returned as set or not set only, and its name is in `token_hidden`.
- **Database.** For everyone, the Database page and API return no database user, only `user_set`.
- **Audit log.** In `meta`, every key that holds a personal value (such as `email`, `name`, `npmpro_username`, `client_id`,
  `from_address`, `account_id` or `identity`) is `null` at any depth, so the names of access lists or webhooks in the
  meta are `null` too. The expanded user of an entry keeps its id only. `token_hidden` lists the nulled paths. The
  `list_audit_log` and `get_audit_entry` MCP tools read the same filter. The audit log search `query` still matches the
  stored meta, so a token can test whether a given personal value appears in the log.
- **Users.** The token's own user and the expanded owner of an item show the name, email address and username.

## Rules

- A token never has more than its owner. Each permission is the lower of the token's and the owner's current one, on
  every request: lowering a user's permissions lowers their tokens at once.
- A token of a user with [Allowed Proxy Hosts](Usage-Settings-and-users#allowed-proxy-hosts) reaches those hosts too,
  while the token may see proxy hosts. Only an administrator's session changes the list
  (`PUT /api/users/<id>/permissions` with `meta.proxy_host_ids`).
- A token stops working when it is revoked, when it expires, or when its owner is disabled or deleted. A password
  change, an MFA change or "Sign out everywhere" does not end tokens: revoke them for that.
- The Administrator switch gives the token an administrator's control of the instance (settings, the audit log,
  backups, monitoring, raw nginx config, the database), except for the [session only](#session-only-settings-and-actions)
  areas below.
- The token is shown once when it is created. NPMpro stores only a hash of it.
- Tokens are never in backups. Restoring the Users part of a backup deletes the API tokens of every user except the
  administrator who runs the restore; those users create new tokens. The deleted tokens are in the audit log (revoked,
  reason restore). Restoring other parts and merging keep every token.
- Creating, revoking and expiring a token and its first use are in the audit log, and every change a token makes
  shows the token's name next to the user.

### Session only settings and actions

Some writes need a signed-in session, whatever the token's switches. A token that tries one is refused with 403.

| Setting or action | Why a token may not change it |
| --- | --- |
| Users: create, list, edit, disable, delete, their permissions and tokens | No token manages users. A token reads only its own user (`GET /api/users/me`, or its own id). |
| Your own password, MFA, sessions, picture, language, OIDC link, name, username and email, and refreshing a sign-in token (`GET /api/tokens`) | They belong to the person signing in, and a refresh is for someone who already has a session token. |
| API tokens: create, list, revoke | A token cannot manage tokens. |
| OIDC settings (including password login on or off), the OIDC test and the button icon | They decide who can sign in. The test sends the stored client secret to the issuer in the request, and the icon address is fetched. |
| Forward authentication settings | They decide who signs in. |
| The nginx checks of the admin pages (`/api/auth`, `/api/auth/admin`) | They are for browser pages only. |
| CrowdSec settings and the connection test | The LAPI and AppSec URLs receive the stored key, and the test sends it to a URL in the request. |
| GeoIP settings | The account id and the stored license key travel together. |
| The ACME server | The instance CA receives the account and every new certificate request. |
| Replacing or deleting an ACME account | It deactivates the account at the CA and cannot be undone. |
| Dynamic DNS IP services (`ipv4_services`, `ipv6_services`) and resolver, nginx resolver addresses | They decide where lookups go. |
| Mail server settings | They are the server and the login the app mails go through. |
| Notifications settings (public URL, default mail language) | The public URL is the address in password reset links. |
| Webhooks: create, edit, rotate the secret | The request chooses where signed deliveries go, and the signing secret is in the answer only. |
| A backup or an export with **Include secrets** | The file holds private keys, password hashes and credentials, and comes back in the same request. |
| Taking over an older installation (`/api/migration`) | It fills an empty instance with the items, and by choice the users, of another installation. |
| The passphrase of a backup schedule (create, or edit with a passphrase) | A passphrase the token chooses would open the secrets of every scheduled backup. |
| Testing a database move target and starting a move | A test connects to a server the request chooses and sends a password there; a move sends every table, password and token hashes to the target. |
| Restoring or merging the Users, OIDC, Notifications, Runtime, CrowdSec, Monitoring (GeoIP) and Webhooks parts of a backup | They change who signs in or where a stored secret goes. |

A token may still save the other ACME, Dynamic DNS and nginx fields (a body that repeats the value in use is
accepted), create and export backups without secrets, and create schedules without a passphrase. Raw nginx config is
not session only: an Administrator token can write it.
