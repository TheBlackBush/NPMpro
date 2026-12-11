# Configuration

Most settings live in the web UI under Settings, and that is the normal place to change them. Startup-only options are environment variables in your `compose.yaml`. This page explains how the two work together and lists every setting with its variable.

Every setting can also be set with an environment variable in your `compose.yaml`:

- **A variable wins and locks the field.** The field shows the value of the variable and cannot be changed in the UI. Its badge reads "Set by environment", and hovering it, focusing it with the keyboard or tapping it on a touch screen shows the variable in a tooltip: "Set by ACME_KEY_TYPE". A field that another variable forces gets its own badge, and the badge's tooltip gives the reason: "Follows ACME_KEY_SIZE" (`ACME_KEY_SIZE` set alone is an ECDSA curve, so the key type stays ECDSA; an RSA size only works together with `ACME_KEY_TYPE=rsa`), "Off because of ACME_OCSP_STAPLING" (Must-Staple needs OCSP stapling), "Required by ACME_MUST_STAPLE" (OCSP stapling stays on) and "Required by GOA" (GoAccess reads the log files, so Write log files stays on; "Required by the GoAccess report" when the setting turned GoAccess on; "Required by CROWDSEC_ENABLED" or "Required by CrowdSec" when CrowdSec is enabled by the variable or in Settings, CrowdSec).
- **Remove the variable to manage the field in the UI again.** Changing or removing a variable needs the container to be recreated (`docker compose up -d`), like any change in `compose.yaml`.
- **The Environment page** (Settings, Environment) lists the startup variables (ports, bindings, PUID/PGID, `NGINX_QUIC_BPF`, `CLEAR_CLIENT_HEADERS` and PHP, database, first start) with their value or default, among them `TZ`, `GOA` and `GOACLA`, which are also settings, and every setting that a variable locks. Values of passwords and keys are never shown, only whether they are set (also the database user names and `COOKIE_SECRET`). The first administrator's email address (`INITIAL_ADMIN_EMAIL`) is shown to administrators and marked as used on the first start only; an API token sees it only as set. The page also lists `COOKIE_SECRET`, `SECRET_KEY`, the MySQL TLS variables (`DB_MYSQL_SSL`, `DB_MYSQL_SSL_REJECT_UNAUTHORIZED`, `DB_MYSQL_SSL_VERIFY_IDENTITY`) and `NPMPRO_SECRET_KEY_FILE`.
- **"Restart required" settings** (Time zone, GoAccess report and the GoAccess options) are read when the container starts. Saving them stores the value; the section then shows "Restart the container to apply" with the fields until you restart the container (`docker restart npmpro`).
- Variables that are only read at startup and have no field (ports, bindings, `PUID`/`PGID`, `DISABLE_HTTP`, `NGINX_QUIC_BPF`, `CLEAR_CLIENT_HEADERS`, PHP, database, `INITIAL_*`) stay in `compose.yaml`; the [compose.yaml](https://github.com/TheBlackBush/NPMpro/blob/develop/compose.yaml) lists every supported variable with its default.
- **Secret variables can come from files** (Docker and Compose secrets), so they stay out of `compose.yaml` and `docker inspect`: see [Secrets from files](Configuration-Secrets-from-files#secrets-from-files).

`ACME_SERVER`, `ACME_EMAIL`, `ACME_EAB_KID` and `ACME_EAB_HMAC_KEY` set the ACME account of the instance. Each one wins over Settings, Certificates and locks its field there; the two EAB keys lock together. Without them the account is set in Settings, Certificates, ACME account, and the container no longer registers an account when it starts: the first certificate request registers it. The container's start log shows the ACME CA (and whether it comes from the environment, Settings or the default), whether an account for it exists, and whether an email is set (and whether it comes from the environment or from Settings); the email address itself is never printed. The email (also `ACME_EMAIL`) is stored with the account and kept in backups; the EAB keys are never stored after the registration, never returned and never in a backup.

## How values are classified

Every setting and variable belongs to one of three classes. The class decides where its value is shown, where it is stored and what a backup keeps.

- **Secret** (passwords, keys, tokens): never shown. The page and the API only say that it is set. When it is saved in the UI it is sealed with the instance key, and it is never copied from the environment into the database (the first-start admin password is stored only as a hash). One exception: the CrowdSec API key is also written to `/data/npmpro/crowdsec.conf` (mode 600), because the bouncer reads it there. Log lines hide secrets by their key names (`password=...`, `"api_key": ...`), and also by their value: the value of every secret variable that is set (also one given through a `_FILE` variable) is replaced by `[hidden]` in the backend log, as it is, in its JSON form and in its escaped form. A value of fewer than 8 characters is not hidden by value, only by its key name. Secrets are only in a backup that includes secrets.
- **Personal** (email addresses and names of people): shown to signed-in administrators. It is present in every backup. Log lines no longer name an email address (the first admin and a user created by an OIDC sign-in are logged without it, an OIDC sign-in names the OIDC subject, and the access list user names are counted, not listed), and API tokens read personal values as null, see [API tokens and MCP](API-tokens-and-MCP#what-a-token-reads).
- **Plain** (everything else): shown.

A few values are copied from the environment, each only where it is needed: `ACME_EMAIL` (personal) becomes the email of the instance ACME account, and on the first start `INITIAL_ADMIN_EMAIL` (personal) and `INITIAL_ADMIN_PASSWORD` (secret, stored as a hash) create the first admin and `INITIAL_DEFAULT_PAGE` (plain) sets the default site.

Credential ids (the SMTP username, the OIDC client id, the GeoIP account id and the database users) are plain values, but API tokens treat them like personal values: they read them as null.

## When a variable and a saved setting disagree

Some settings can be set in the web UI and by an environment variable in `compose.yaml`. When the variable is set, it wins over the value saved in the UI. The saved value is kept, not deleted. When you remove the variable and restart the container, the saved value applies again.

- **At start:** when at least one saved setting is hidden, the log has one info line that names the variables and the setting keys, never their values. It is written once each time the backend starts: a start that fails and is retried does not repeat it. For example:

  `Saved settings hidden by environment variables (they apply again when the variable is removed): SMTP_PASSWORD (email.password), TZ (advanced.time_zone)`

  A setting whose saved value equals the variable is not listed. A list (for example `GEOIP_EDITIONS` or `TRUST_IP`) with the same entries in another order counts as equal. A saved secret, such as a password, is listed whenever one is saved, because secrets are not compared.
- **In the UI:** a Settings card with a hidden setting shows the note "A saved value is hidden by NAMES. It applies again when the variable is removed." The Environment page marks the setting as "saved value hidden" in its list of locked settings.
- **The instance CA:** a CA saved in Settings, Certificates that differs from `ACME_SERVER` is named in the start-up line and marked on the Environment page. Its card in Settings, Certificates shows no note.

`ACME_EMAIL` is copied to the registered ACME account at the CA at start. While the account still has its previous email, for example because the CA refused the change, the ACME card in Settings, Certificates says "The account at the CA still has its previous email." and shows the error. After you remove `ACME_EMAIL`, the account keeps its last email and nothing is sent to the CA.

The `INITIAL_*` variables (the first admin) are used on the first start only. Changing them later changes nothing.

## COOKIE_SECRET

`COOKIE_SECRET` is the secret that signs the session cookie of the web UI. It is a startup variable without a field in the web UI, and it is optional:

- **Without it, NPMpro makes a random secret on the first start and keeps it in `/data/npmpro/cookie-secret`** (readable only by the NPMpro process). Users stay signed in across restarts, recreates and upgrades, and across a [database move](Database), which restarts NPMpro, as long as the data volume is kept. The file is not part of a [backup](Backup-and-restore): an instance restored on a new data volume makes a new one, and everyone signs in again once.
- **Set it when the secret should not live in the data volume**, or when several containers must accept the same cookies. A set value always wins over the file.
- **Keep the value.** Changing it, or deleting the file when it is not set, signs everyone out once, because the existing cookies no longer match.
- **If the file cannot be written** (a read-only data volume), NPMpro logs a warning and uses a secret for that start only, so a restart signs everyone out until `COOKIE_SECRET` is set.
- **It is listed on the Environment page** as set or not set, never with its value.
- **Treat it like a password.** It signs the session cookie (the session inside is still checked by NPMpro), so do not publish it, do not commit it to a repository and keep it out of screenshots and logs.

Use a long random value (32 random bytes written as 64 hex characters is plenty). Any of these makes one:

```bash
openssl rand -hex 32
```

```bash
head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; echo
```

If neither is available on your host, let the NPMpro container make one (replace `npmpro` with your container name):

```bash
docker exec npmpro node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Put the result into `compose.yaml` and recreate the container (`docker compose up -d`):

```yaml
    environment:
      - "COOKIE_SECRET=<the generated value>"
```

If you moved from NPMplus, users only stay signed in through the upgrade when you already used a static `COOKIE_SECRET` there and keep it, see [Upgrading from NPMplus](Upgrading-from-NPMplus).

## Removed variables and upgrade notes

Variables that are not supported anymore, and what changed for installs that update, are on [Upgrade notes](Upgrade-notes).
