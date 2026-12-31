# Configuration

Most settings live in the web UI under Settings. Startup-only options, and any setting you want to pin, are variables in your [compose.yaml](https://github.com/TheBlackBush/NPMpro/blob/main/compose.yaml), which lists every supported variable with its default. This page is for administrators.

## Three rules

- **A variable wins and locks the field.** The field shows the variable's value and cannot be changed in the UI. Its badge names the variable, or the reason when another variable forces the field.
- **Remove the variable and recreate the container to use the UI again** (`docker compose up -d`). Any change in `compose.yaml` needs a recreate.
- **Secrets can come from files.** A Docker or Compose secret keeps a password out of `compose.yaml` and `docker inspect`, see [Secrets from files](Configuration-Secrets-from-files#secrets-from-files).

| I want to... | Page |
|---|---|
| Find a setting's variable and when a change applies | [Settings table](Configuration-Settings-table) |
| Keep passwords out of `compose.yaml` | [Secrets from files](Configuration-Secrets-from-files) |
| Set the key that seals stored secrets, or rotate it | [Instance key](Instance-key) |
| Set the secret that signs the session cookie | [COOKIE_SECRET](#cookie_secret) below |
| Run scripts before NPMpro starts | [Prerun scripts](Configuration-Secrets-from-files#prerun-scripts-expert-option) |
| See which variables were removed | [Upgrade notes](Upgrade-notes) |

Settings, Environment lists every startup variable with its value or default, and every setting a variable locks. Passwords and keys show only whether they are set. The `INITIAL_*` variables are read on the first start only. `INITIAL_ADMIN_USERNAME` (optional) gives the first administrator a username and works only together with `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD`, see [Quick setup](Quick-setup#3-sign-in-the-first-time). Time zone, GoAccess report and the GoAccess options are read at start: saving stores the value, then restart (`docker restart npmpro`).

`ACME_SERVER`, `ACME_EMAIL`, `ACME_EAB_KID` and `ACME_EAB_HMAC_KEY` set the ACME account of the instance. Each wins over Settings, Certificates & TLS and locks its field. Without them the first certificate request registers the account. The email is kept in backups, the EAB keys never.

## How values are classified

Every setting and variable is one of three classes. The class decides where a value is shown and what a backup keeps.

- **Secret** (passwords, keys, tokens): never shown, the page and the API only say whether it is set. A secret saved in the UI is sealed with the [instance key](Instance-key); one given as a variable is never copied into the database (the first administrator's password only as a hash). Secrets are hidden in the backend log ([Monitoring](Monitoring)), and a backup holds them only when it includes secrets. The CrowdSec API key is also written to `/data/npmpro/crowdsec.conf` (mode 600) for the bouncer.
- **Personal** (email addresses, usernames and names of people): shown to signed-in administrators and present in every backup. API tokens read personal values and credential ids (SMTP username, OIDC client id, GeoIP account id, database users) as null, except the name, email address and username of a user, see [API tokens and MCP](API-tokens-and-MCP#what-a-token-reads).
- **Plain** (everything else): shown.

## When a variable and a saved setting disagree

The saved value is kept and applies again when you remove the variable and restart. At each start one log line names the variables and setting keys that hide a saved value, never the values: `Saved settings hidden by environment variables (they apply again when the variable is removed): SMTP_PASSWORD (email.password), TZ (advanced.time_zone)`.

## Reloads and long connections

When nginx reloads, the old workers keep their open connections (websockets, downloads, streams) for `NGINX_WORKER_SHUTDOWN_TIMEOUT` (default `1h`). After that time nginx closes them and the clients reconnect.

HTTP/3 connections can fail for a moment while old workers are still running, because nginx may hand their packets to the wrong worker. If HTTP/3 is unreliable after changes, set a shorter time (for example `60s`), or turn on `NGINX_QUIC_BPF` with the capabilities named in [Troubleshooting](Troubleshooting).

- **Longer:** websockets survive more host saves, but old workers stay in memory longer.
- **Shorter:** connections of a disabled host end sooner and old workers go away sooner.
- **Reloads follow real changes:** a save that changes the nginx config reloads nginx. The certificate check (every `CERTBOT_RUN_INTERVAL` hours, default 3) reloads it only when a certificate in use or an OCSP response changed. With ECH on, the key rotation reloads it every `ECH_ROTATION_INTERVAL` hours.

## COOKIE_SECRET

You do not need this: NPMpro makes a random secret for the session cookie on the first start and keeps it in `/data/npmpro/cookie-secret`. Users stay signed in across restarts, recreates, upgrades and a [database move](Database) as long as the data volume is kept. The file is not in a [backup](Backup-and-restore): an instance restored on a new data volume makes a new one, and everyone signs in once again.

Set `COOKIE_SECRET` when the secret should not live in the data volume, or when several containers must accept the same cookies. It wins over the file.

- **Keep the value, and treat it like a password.** Changing it, or deleting the file when it is not set, signs everyone out once.
- **A read-only data volume** cannot keep the file: NPMpro warns and uses a secret for that start only, so each restart signs everyone out until `COOKIE_SECRET` is set.

Make a value of 32 random bytes as 64 hex characters:

```bash
openssl rand -hex 32
```

Put it into `compose.yaml`, then recreate:

```yaml
    environment:
      - "COOKIE_SECRET=<the generated value>"
```
