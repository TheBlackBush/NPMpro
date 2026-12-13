# API tokens and MCP

Scripts and AI assistants use the NPMpro API with an API token instead of a password. A token belongs to one user and
works whether password login is off, OIDC is the only sign-in, or the user has MFA.

## Creating a token

Open the user menu (your avatar, top right) and choose **Account**, then **API tokens** in the list on the left. That
part lists your tokens, each with its marks (**Administrator**, **Allow delete**, **Expired**), a summary line of its
permissions ("Manage all", "Read only" or for example "Manage 1 · View 1 · 4 hidden"), and its expiry, last use and
creation date. The **Permissions** button under the summary opens a popover (a bottom sheet on a phone) with the six
sections and their levels, Item Visibility, Administrator and Allow delete. Below the list, **Send the token in
this header** shows the header with a copy button and a link to the API reference. To make one:

1. Choose **New token**.
2. **Name** (up to 100 characters, to tell the token apart from your others) and **Expiry**: **30 days**, **90 days**
   (the default), **365 days**, **On a date** (then **Expiry date**, tomorrow or later) or **No expiry**.
3. **Item Visibility**: **Created Items Only** or **All Items**, one choice of a segmented control. **All Items** is
   offered only when your own visibility is all items.
4. **Permissions**: one row per section (proxy hosts, redirection hosts, 404 hosts, streams, access lists and
   certificates) with **Manage**, **View Only** and **Hidden**. **Set all** at the top sets every section at once. A
   level above your own cannot be chosen, also through Set all (a section then gets your own level). Choosing a section
   turns on what it needs, such as access lists for proxy hosts, when your own permissions allow it.
5. **Administrator** (only for administrators): the token acts as an administrator for settings, the audit log,
   backups and monitoring, but never for users or the sign-in settings. It is off by default; keep such a token like
   your password.
6. **Allow delete**: lets the token delete (delete requests, replace restores and the MCP delete tools). It is off by
   default.
7. **Create**. The token is shown once, with the note "Copy your token now": copy the token, or the header with the
   token in it, or choose **Copy the Claude Code command**, which copies the command that adds this instance to Claude
   Code with the new token filled in. Then choose **Done**.

To end a token, choose **Revoke** on its row in the list and confirm. It stops working at once.

The API tokens part of the Account window uses `POST /api/users/me/api-tokens` (described in the [API
reference](#api-reference) below). The route needs a signed-in session, so scripts do not create tokens: a token cannot
create tokens.

## Using a token

    curl -H "Authorization: Bearer npmpro_..." https://npm.example.com:81/api/nginx/proxy-hosts

- Send the token in the `Authorization` header only, never in the address.
- When a request carries a token, the token acts: a session cookie sent with it is ignored. Only a bearer that starts
  with `npmpro_` is a token: any other `Authorization: Bearer` header (an auth proxy's own) is ignored, and the session
  cookie works as before.
- Without the token's Allow delete switch, every DELETE request with the token is refused, and so is a restore that
  replaces parts of a backup (a merge is allowed); turn it on for scripts and MCP clients that should delete.
- Five failed token attempts from one address in five minutes block that address for the rest of the five minutes.
- The API reference is at `/api-reference` on the admin port (signed in), see [API reference](#api-reference) below.
- Expiry: 30, 90 or 365 days, a date, or none (default 90 days).

## Administrators: Settings, API access

Administrators see every API token of every user in Settings, **API access** (under Administration). The table gives
each token's owner, permissions, expiry, last use and creation date, and **Revoke** stops any token at once, including
another user's. Users create their own tokens in the user menu; administrators cannot create or edit a token for
someone else. The **API documentation** card opens the API reference and shows the authentication header; on a
phone each token is a card.

## API reference

The API reference is at `https://<admin address>/api-reference` (signed in; `/api/docs` leads there too). It opens from
the API tokens part of the Account window and from Settings, API access. The left column lists the groups and routes and
has a search (press `/`); the middle shows what a route does, what it needs (the Needs line), its parameters, request
fields and answers; the right shows the request as curl, Node or Python (one choice for the whole page), an example
answer and **Try it**, which runs the request on this instance as you. To run it as a token, choose **Use a token** at
the top and paste it: the page keeps it only until you reload. Every route has its own link, for example
`/api-reference#proxy-hosts/post-nginx-proxy-hosts`. The page follows the app's light or dark theme.

## What a token reads

A token reads settings without the personal values and account ids, so a script or an assistant never sees them.
Secrets are never returned to anyone.

- **Settings.** In the answers of Settings, OIDC (client id), Email (username, from address, from name, reply to),
  Notifications (alert addresses), GeoIP (account id) and ACME (the account email, also in the accounts list) these
  values are `null` and `token_hidden` lists the names that were present. The dedicated answers always carry
  `token_hidden` (an empty list when nothing was present). `GET /api/settings` returns every row, and only a row that
  had a hidden field carries `token_hidden`. A session gets every value and no `token_hidden`.
- **Environment page.** A variable that holds an email address or an id (on this page that is
  `INITIAL_ADMIN_EMAIL`) is returned as set or not set only, and the answer lists the names in `token_hidden`.
- **Database.** For everyone, the Database page and the database API return no database user, only `user_set` (a SQLite connection has neither).
- **Audit log.** In `meta`, every key named `email`, `name`, `nickname`, `client_id`, `username`, `from_address`,
  `from_name`, `reply_to`, `alerts_addresses`, `account_id` or `identity` is `null` at any depth. So the names of access
  lists or webhooks in the meta are `null` for a token too. The expanded user of an entry keeps its id and has `email`,
  `name` and `nickname` as `null`. `token_hidden` lists the paths that were nulled. The `list_audit_log` and
  `get_audit_entry` MCP tools read the same filter.
- **Accepted limit.** The `query` parameter of the audit log search still matches the stored meta, so a token can find
  out whether a given personal value appears in the log by searching for it.

## Rules

- A token never has more than its owner. Each permission is the lower of the token's and the owner's current one, on
  every request: lowering a user's permissions lowers their tokens at once.
- A token stops working when it is revoked, when it expires, or when its owner is disabled or deleted. A password
  change, an MFA change or "Sign out everywhere" does not end tokens: revoke them for that.
- An administrator's token acts as an administrator only when its Administrator switch is on. The switch gives the
  token an administrator's control of the instance (settings, the audit log, backups, monitoring, raw nginx config, the
  database), except for the [session only](#session-only-settings-and-actions) areas below. Keep such a token like the
  administrator's password.
- The token is shown once when it is created. NPMpro stores only a hash of it.
- Tokens are never in backups. Restoring the Users part of a backup deletes the API tokens of every user except the
  administrator who runs the restore, even users who come back with the same name and email: they create new tokens.
  The deleted tokens are in the audit log (revoked, reason restore). Restoring other parts and merging keep every
  token.
- Creating, revoking and expiring a token and its first use are in the audit log, and every change a token makes
  shows the token's name next to the user.

### Session only settings and actions

Some writes need a signed-in session, whatever the token's switches. A token that tries one is refused with 403.

| Setting or action | Why a token may not change it |
| --- | --- |
| Users: create, list, edit, disable, delete, their permissions and tokens | No token manages users. A token reads only its own user (`GET /api/users/me`, or its own id). |
| Your own password, MFA, sessions, picture, language, OIDC link, name and email, and refreshing a sign-in token (`GET /api/tokens`) | They belong to the person signing in, and a refresh is for someone who already has a session token. |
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
| The passphrase of a backup schedule (create, or edit with a passphrase) | A passphrase the token chooses would open the secrets of every scheduled backup. |
| Restoring or merging the Users, OIDC, Notifications, Runtime, CrowdSec, Monitoring (GeoIP) and Webhooks parts of a backup | They change who signs in or where a stored secret goes. |

- A token may still save the other ACME, Dynamic DNS and nginx fields. A body that repeats the ACME server or the IP
  service or resolver value in use is accepted; one that changes it is refused.
- A token may create and export backups without secrets, create schedules without a passphrase and edit other fields of
  a schedule (its stored passphrase stays). Stored backups made with secrets by a session or the schedule stay
  encrypted with a passphrase or the instance key that the token did not choose.
- Raw nginx config (the advanced config of a host, the custom nginx files) is not session only: an Administrator token
  can write it.
