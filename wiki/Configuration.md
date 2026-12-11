# Configuration

Most settings live in the web UI under Settings, and that is the normal place to change them. Startup-only options are environment variables in your `compose.yaml`. This page explains how the two work together and lists every setting with its variable.

Every setting can also be set with an environment variable in your `compose.yaml`:

- **A variable wins and locks the field.** The field shows the value of the variable and cannot be changed in the UI. Its badge reads "Set by environment", and hovering it, focusing it with the keyboard or tapping it on a touch screen shows the variable in a tooltip: "Set by ACME_KEY_TYPE". A field that another variable forces gets its own badge, and the badge's tooltip gives the reason: "Follows ACME_KEY_SIZE" (`ACME_KEY_SIZE` set alone is an ECDSA curve, so the key type stays ECDSA; an RSA size only works together with `ACME_KEY_TYPE=rsa`), "Off because of ACME_OCSP_STAPLING" (Must-Staple needs OCSP stapling), "Required by ACME_MUST_STAPLE" (OCSP stapling stays on) and "Required by GOA" (GoAccess reads the log files, so Write log files stays on; "Required by the GoAccess report" when the setting turned GoAccess on; "Required by CROWDSEC_ENABLED" or "Required by CrowdSec" when CrowdSec is enabled by the variable or in Settings, CrowdSec).
- **Remove the variable to manage the field in the UI again.** Changing or removing a variable needs the container to be recreated (`docker compose up -d`), like any change in `compose.yaml`.
- **The Environment page** (Settings, Environment) lists the startup variables (ports, bindings, PUID/PGID, `NGINX_QUIC_BPF`, `CLEAR_CLIENT_HEADERS` and PHP, database, first start) with their value or default, among them `TZ`, `GOA` and `GOACLA`, which are also settings, and every setting that a variable locks. Values of passwords and keys are never shown, only whether they are set (also the database user names and `COOKIE_SECRET`). The first administrator's email address (`INITIAL_ADMIN_EMAIL`) is shown to administrators and marked as used on the first start only; an API token sees it only as set. The page also lists `COOKIE_SECRET`, `SECRET_KEY`, the MySQL TLS variables (`DB_MYSQL_SSL`, `DB_MYSQL_SSL_REJECT_UNAUTHORIZED`, `DB_MYSQL_SSL_VERIFY_IDENTITY`) and `NPMPRO_SECRET_KEY_FILE`.
- **"Restart required" settings** (Time zone, GoAccess report and the GoAccess options) are read when the container starts. Saving them stores the value; the section then shows "Restart the container to apply" with the fields until you restart the container (`docker restart npmpro`).
- Variables that are only read at startup and have no field (ports, bindings, `PUID`/`PGID`, `DISABLE_HTTP`, `NGINX_QUIC_BPF`, `CLEAR_CLIENT_HEADERS`, PHP, database, `INITIAL_*`) stay in `compose.yaml`; the [compose.yaml](https://github.com/TheBlackBush/NPMpro/blob/develop/compose.yaml) lists every supported variable with its default.
- **Secret variables can come from files** (Docker and Compose secrets), so they stay out of `compose.yaml` and `docker inspect`: see [Secrets from files](#secrets-from-files).

`ACME_SERVER`, `ACME_EMAIL`, `ACME_EAB_KID` and `ACME_EAB_HMAC_KEY` set the ACME account of the instance. Each one wins over Settings, Certificates and locks its field there; the two EAB keys lock together. Without them the account is set in Settings, Certificates, ACME account, and the container no longer registers an account when it starts: the first certificate request registers it. The container's start log shows the ACME CA (and whether it comes from the environment, Settings or the default), whether an account for it exists, and whether an email is set (and whether it comes from the environment or from Settings); the email address itself is never printed. The email (also `ACME_EMAIL`) is stored with the account and kept in backups; the EAB keys are never stored after the registration, never returned and never in a backup.

When a saved setting applies:

| Settings page | Field | Variable | Applies |
|---|---|---|---|
| Certificates & TLS | ACME account (CA, email, EAB keys) | `ACME_SERVER`, `ACME_EMAIL`, `ACME_EAB_KID` + `ACME_EAB_HMAC_KEY` | on Connect (the account registers; a CA that cannot be reached can be saved anyway and registers at the next certificate request) |
| Certificates & TLS | Key type | `ACME_KEY_TYPE` | to the next certificate |
| Certificates & TLS | Key size | `ACME_KEY_SIZE` | to the next certificate |
| Certificates & TLS | ACME profile | `ACME_PROFILE` | to the next certificate (the list shows the profiles the CA offers) |
| Certificates & TLS | OCSP Must-Staple | `ACME_MUST_STAPLE` | to the next certificate |
| Certificates & TLS | Verify the ACME server certificate | `ACME_SERVER_TLS_VERIFY` | to the next certificate |
| Certificates & TLS | Renewal check interval | `CERTBOT_RUN_INTERVAL` | immediately |
| Certificates & TLS | Warn before expiry: days before expiry a certificate counts as expiring soon (at most a third of its lifetime) | `CERT_WARNING_DAYS` (1 to 60, default 14; a set variable locks the field, and any other value stops the container from starting) | immediately |
| Certificates & TLS | OCSP stapling for ACME certificates | `ACME_OCSP_STAPLING` | on save, with an nginx reload |
| Certificates & TLS | OCSP stapling for custom certificates | `CUSTOM_OCSP_STAPLING` | on save, with an nginx reload |
| Certificates & TLS | Default certificate: Certificate for unknown hosts and the web UI | `DEFAULT_CERT_ID` | on save, with an nginx reload |
| Certificates & TLS | ECH key rotation interval | `ECH_ROTATION_INTERVAL` | immediately |
| Network | Trusted proxy IPs | `TRUST_IP` | on save, with an nginx reload |
| Network | Trust Cloudflare | `TRUST_CLOUDFLARE` | on save, with an nginx reload |
| Forward authentication | Anubis, Tinyauth, OAuth2 Proxy, VoidAuth, Authelia and Authentik upstream | `AUTH_REQUEST_<PROVIDER>_UPSTREAM` (`ANUBIS`, `TINYAUTH`, `OAUTH2PROXY`, `VOIDAUTH`, `AUTHELIA`, `AUTHENTIK`) | on save, with an nginx reload |
| Forward authentication | Custom Anubis images | `AUTH_REQUEST_ANUBIS_USE_CUSTOM_IMAGES` | on save, with an nginx reload |
| Logs & monitoring | Write log files | `LOGROTATE` | on save, with an nginx reload |
| Logs & monitoring | Log format (Classic or JSON; switch to JSON once CrowdSec reads the log with the NPMpro collection, see [CrowdSec](CrowdSec-Log-format#json-log-format-and-the-npmpro-parser)) | `NGINX_LOG_FORMAT` (`classic` or `json`; any other value stops the container from starting) | on save, with an nginx reload |
| Logs & monitoring | TLS handshake log (needs Write log files, off while `LISTEN_PROXY_PROTOCOL_HTTPS` is on, see [CrowdSec](CrowdSec-TLS-handshake-log#tls-handshake-log)) | `NGINX_TLS_HANDSHAKE_LOG` (`true` or `false`; any other value stops the container from starting) | on save, with an nginx reload |
| Logs & monitoring | Log rotations kept | `LOGROTATIONS` | immediately |
| Logs & monitoring | GoAccess report | `GOA` | after a restart |
| Logs & monitoring | GoAccess options (keep report data, anonymize visitor IPs, drop query strings, full operating system versions, resolve host names) | `GOACLA` (one variable for all of them) | after a restart |
| Logs & monitoring | Traffic statistics, keep statistics for, show visitor IPs, count unique visitors, visitor limit per host and day | `TRAFFIC_STATS`, `TRAFFIC_RETENTION_DAYS`, `TRAFFIC_SHOW_IPS`, `TRAFFIC_UNIQUE_VISITORS`, `TRAFFIC_VISITORS_CAP` | on save |
| Logs & monitoring | Live log, Lines shown on open (earlier lines a live log stream starts with, 0 to 1000, default 200) | `LIVE_LOG_HISTORY` (a number from 0 to 1000; up to 4 digits are accepted and above 1000 counts as 1000, 5 or more digits or anything that is not a number stops the container from starting) | on save |
| GeoIP | Provider (DB-IP Lite or MaxMind GeoLite2), DB-IP databases, MaxMind account ID, license key, databases | `GEOIP_PROVIDER`, `GEOIP_DBIP_EDITIONS`, `GEOIP_ACCOUNT_ID`, `GEOIP_LICENSE_KEY`, `GEOIP_EDITIONS` | on save (the download starts) |
| Landing pages | Default site (congratulations, 404, 444, redirect or custom HTML), the pages for errors, access and CrowdSec, and the visit time on the pages (UTC, local, or local and UTC) | `INITIAL_DEFAULT_PAGE` (first start only), `BAN_TEMPLATE_PATH` and `CAPTCHA_TEMPLATE_PATH` (set from Landing pages) | on save, with an nginx reload |
| CrowdSec | Enable the bouncer, LAPI URL, API key, AppSec URL | `CROWDSEC_ENABLED`, `CROWDSEC_LAPI_URL`, `CROWDSEC_API_KEY`, `CROWDSEC_APPSEC_URL` | on save, with an nginx reload |
| Authentication | Issuer URL, client ID, client secret, redirect domain, require a verified email, disable password login, skip two-factor after OIDC | `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_DOMAIN`, `OIDC_REQUIRE_VERIFIED_EMAIL`, `OIDC_DISABLE_PASSWORD`, `OIDC_SKIP_MFA` | on save |
| Authentication | Allow password reset by mail (default off; needs mail, a public URL and password sign-in, see [Authentication](Authentication#password-reset-by-mail)) | `PASSWORD_RESET` (`true` or `false`; any other value stops the container from starting) | on save |
| nginx | Worker processes, worker connections, worker shutdown timeout | `NGINX_WORKER_PROCESSES`, `NGINX_WORKER_CONNECTIONS`, `NGINX_WORKER_SHUTDOWN_TIMEOUT` | on save, with an nginx reload |
| nginx | Pin workers to CPUs | `NGINX_CPU_AFFINITY` (`off`, `auto` or a CPU list such as `16-19`, `16,18,20`) | on save, with an nginx reload |
| nginx | Log requests for missing files | `NGINX_LOG_NOT_FOUND` | on save, with an nginx reload |
| nginx | TLS 1.2, NIST P curves (secp521r1, secp384r1, secp256r1), RSA PKCS#1 signature algorithms | `NGINX_DISABLE_TLS12` (inverted), `NGINX_TRUST_SECPR1`, `NGINX_TRUST_RSA_PKCS1` | on save, with an nginx reload |
| nginx | Post-quantum only (X25519MLKEM768): turns TLS 1.2 and the NIST P curves off and locks them | `NGINX_FORCE_X25519MLKEM768` | on save, with an nginx reload |
| nginx | Modules: njs, LDAP, NTLM, virtual host traffic status | `NGINX_LOAD_NJS_MODULE`, `NGINX_LOAD_LDAP_MODULE`, `NGINX_LOAD_NTLM_MODULE`, `NGINX_LOAD_VHOST_TRAFFIC_STATUS_MODULE` | on save, with an nginx reload |
| nginx | DNS servers for upstream names, space separated (IPv4 or [IPv6], optional :port, at most 8). Empty (the default): the container's /etc/resolv.conf | `NGINX_RESOLVER` | on save, with an nginx reload; also Settings, nginx, DNS resolver; a set variable locks the field |
| nginx | Answer names from /etc/hosts (default `true`) | `NGINX_RESOLVER_HOSTS` | on save, with an nginx reload; also Settings, nginx, DNS resolver; a set variable locks the field |
| nginx | Ask for IPv6 addresses too (default `true`) | `NGINX_RESOLVER_IPV6` | on save, with an nginx reload; also Settings, nginx, DNS resolver; a set variable locks the field |
| nginx | How long nginx keeps an answer: seconds, or parts with units such as `30s`, `5m` or `1h30m` (never `ms`, not a bare `0`). Empty (the default): the record's TTL; `0s` or another zero such as `0m` means the same as empty | `NGINX_RESOLVER_VALID` | on save, with an nginx reload; also Settings, nginx, DNS resolver; a set variable locks the field |
| Dynamic DNS | Check every (default `5m`): a time from `1m` to `24h` such as `5m` or `1h30m` | `DDNS_PERIOD` | at once, also Settings, Dynamic DNS; a set variable locks the field |
| Dynamic DNS | Least time between two writes of one record (default `5m`): a time from `1m` to `24h` | `DDNS_COOLDOWN` | at once, also Settings, Dynamic DNS; a set variable locks the field |
| Dynamic DNS | Services that tell the public IPv4 address, space separated, `https://` only (2 to 10, as a new address needs a second service to confirm it, each at most 200 characters; a single URL is ignored with a warning; default `https://api.ipify.org https://ipv4.icanhazip.com https://v4.ident.me`) | `DDNS_IPV4_SERVICES` | at once, also Settings, Dynamic DNS; a set variable locks the field |
| Dynamic DNS | Services that tell the public IPv6 address, same format (default `https://api6.ipify.org https://ipv6.icanhazip.com https://v6.ident.me`) | `DDNS_IPV6_SERVICES` | at once, also Settings, Dynamic DNS; a set variable locks the field |
| Dynamic DNS | DNS servers for the check of a record's name, space separated (IPv4 or [IPv6], optional :port, at most 8). Empty (the default): the container's resolver. Use it when your network answers your own names with a LAN address | `DDNS_RESOLVER` | at once, also Settings, Dynamic DNS; a set variable locks the field |
| Notifications | Mail server host | `SMTP_HOST` | on save |
| Notifications | Port (1 to 65535, default `587`) | `SMTP_PORT` | on save |
| Notifications | Security: STARTTLS (default), TLS or None | `SMTP_SECURITY` (`starttls`, `tls` or `none`) | on save |
| Notifications | Verify certificate (on by default) | `SMTP_VERIFY_TLS` (`true` or `false`) | on save |
| Notifications | User and password | `SMTP_USERNAME`, `SMTP_PASSWORD` (or `SMTP_USERNAME_FILE`, `SMTP_PASSWORD_FILE`) | on save |
| Notifications | Sender name, sender address, reply-to | `SMTP_FROM_NAME`, `SMTP_FROM`, `SMTP_REPLY_TO` | on save |
| Notifications | Public URL: the https address of NPMpro, origin only | `PUBLIC_URL` | on save |
| Notifications | Default mail language (default `en`) | `MAIL_LANGUAGE` (`en`, `de`, `zh`, `fr`, `es`, `pt`, `ru`, `it`, `nl`, `pl`, `ja`, `ko` or `uk`) | on save |
| Notifications | Also send mail alerts to: a comma list of at most 20 plain addresses, none by default | `ALERT_ADDRESSES` (for example `ops@example.com,oncall@example.com`; an address with a space inside, `<`, `>` or a quote stops the container from starting) | on save |
| Notifications | Invitations: offer to mail new users a link to choose a password (default on; needs mail, a public URL and password sign-in, see [Users](Usage#invitations)) | `MAIL_INVITATIONS` (`true` or `false`; any other value stops the container from starting) | on save |
| Notifications | Account notices: mail users when their password or address changes, MFA is turned off or new backup codes are made (default on, see [Notifications](Notifications#account-mails)) | `MAIL_ACCOUNT_NOTICES` (`true` or `false`; any other value stops the container from starting) | on save |
| Advanced | Format nginx configs | `DISABLE_NGINX_BEAUTIFIER` (inverted) | immediately |
| Advanced | Gravatar profile pictures (a real photo only; a user without one, or with Gravatar off, gets their initials drawn by NPMpro) | `DISABLE_GRAVATAR` (inverted) | immediately (a user's picture is refreshed when the user is created (also by the first OIDC sign-in) or saved) |
| Advanced | Time zone | `TZ` | after a restart |

The proxies in Trusted proxy IPs (and Cloudflare's ranges with Trust Cloudflare) are also trusted for `X-Forwarded-Proto` (`http` or `https` only): the upstream gets their value, and Force HTTPS, HSTS and redirection hosts that keep the scheme (Scheme "keep") follow it, so a TLS-terminating proxy or tunnel in front of NPMpro no longer causes a redirect loop. Other clients keep the connection's own scheme. Loopback and unix peers are not trusted for X-Forwarded-Proto: a TLS-terminating proxy on the same host (127.0.0.1) must be added to Trusted proxy IPs. With PROXY protocol listeners, the address that must be trusted is the load balancer's (the connection's peer), not the client address from the PROXY header. `X-Forwarded-Proto` is the only forwarding header whose value NPMpro takes from a trusted proxy (`X-Forwarded-For` only gives the client address); the others are rewritten or removed, see [Headers from clients](Security#headers-from-clients).

Pin workers to CPUs is off by default (the kernel places the nginx workers). **Automatic** binds the workers in turn to the CPUs the container may use (`Cpus_allowed_list` in `/proc/self/status`, also inside a Docker `--cpuset-cpus`). **Custom CPUs** takes a list such as `16-19` or `16,18,20`, and a save is refused when the list names CPUs the container may not use. A stored list is cut to the allowed CPUs when nginx starts or reloads; when nothing is left (or the CPU list cannot be read), nothing is pinned and the log says so once.

Turning on post-quantum only (by `NGINX_FORCE_X25519MLKEM768` or in Settings) overrides `NGINX_DISABLE_TLS12` and `NGINX_TRUST_SECPR1`; the stored TLS 1.2 and P curve settings are not changed.

The five `DDNS_*` variables configure the dynamic DNS updater (see [DNS](DNS)). An invalid value never stops the container: it is ignored with a warning in the log, and the stored setting or the default applies, with the field unlocked.

Changes that need an nginx reload are tested with `nginx -t` first: if the test fails, nothing is saved, the previous files are kept and the nginx message is shown.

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

## DNS resolver

The resolver is the DNS server nginx uses for upstream names (a proxy host's forward host, for example). Set it in Settings, nginx, DNS resolver, or with the `NGINX_RESOLVER`, `NGINX_RESOLVER_HOSTS`, `NGINX_RESOLVER_IPV6` and `NGINX_RESOLVER_VALID` variables (see [Configuration](Configuration)). Empty servers mean the container's own `/etc/resolv.conf`. `NGINX_RESOLVER_VALID` takes a time in seconds or longer: seconds, or parts with units such as `30s`, `5m` or `1h30m` (never `ms`, not a bare `0`); empty uses each record's TTL, and `0s` or another zero such as `0m` means the same as empty.

The default is the line nginx.conf had (`resolver local=on hosts=on ipv6=on;`), so nothing changes until you set it. The line lives in `/data/npmpro/nginx/resolver.conf`, which the container writes at start. A custom `http.conf` or `stream.conf` must not add a second `resolver` line.

Addresses you set replace the container's own resolvers (local=on): a name that only the container's resolver knows, such as another container's name on a Docker network (127.0.0.11), is then no longer found unless one of your addresses answers it.

A save asks each new address once; an address that does not answer gives a warning, and the setting is still saved.

## SECRET_KEY

`SECRET_KEY` is the instance key: the key that seals the stored secrets (DNS credential values, the mail password, the OIDC client secret, webhook URLs and signing secrets, two-factor secrets and others, the full list is in [Security](Security#the-instance-key)) and the password in `database.json`. It is a startup variable without a field in the web UI. Without it the key is a file in the data folder (see `NPMPRO_SECRET_KEY_FILE` below). Set it to keep the key out of `/data`, so that a copy of the data folder does not hold the key that opens its secrets.

- **The value** is standard base64 of exactly 32 bytes. Make one with `openssl rand -base64 32`. Any other value stops the start with "The SECRET_KEY variable (or the file SECRET_KEY_FILE names) must be standard base64 of exactly 32 bytes (openssl rand -base64 32)".
- **`SECRET_KEY_FILE`** reads the value from a file, as for the other secrets, see [Secrets from files](Configuration#secrets-from-files). Set only one of the two: both set stops the start with "SECRET_KEY and SECRET_KEY_FILE are both set: set only one of them." The file must be outside the data folder, for example a Compose secret.
- **Which key is used:** `SECRET_KEY` (or the file it names) when it is set. Otherwise the key file. A new install with neither creates the key file at its first start. The Environment page shows only whether `SECRET_KEY` is set.
- **A key file next to `SECRET_KEY`** is ignored, also when it is not a valid key (the log says so). When it holds the same key, the log warns: "The SECRET_KEY variable is set and <path> holds the same key: delete the file so a copy of /data does not hold the key".
- **Moving an install from the key file to `SECRET_KEY`:** set `SECRET_KEY` to the key file's content as base64 (`base64 -w0 npmpro/secret.key`, run in the data folder on the host), recreate the container, check with `docker exec npmpro secret-key.js status`, then delete the key file and the folder `npmpro/retired-keys` only if you do not need the old keys (see [Backup and restore](Backup-and-restore#instance-key-backups-and-a-rotation)). A backup that was made with the key keeps opening, because it is the same key.
- **Changing the key** is `secret-key.js rotate`, see [Security](Security#rotating-the-key). Changing `SECRET_KEY` by hand to another value makes the start refuse it, see below.

### The start check

NPMpro checks at every start that the key opens the saved secrets, and it never creates a new key where one is lost. The check file `/data/npmpro/secret-key.check` holds a small sealed text that only the key opens. At the start:

- **A new install** (no saved secret, no check file) creates the key file, unless `SECRET_KEY` is set, and writes the check file.
- **An install from before this check** (saved secrets, no check file) must have a key that opens them. It then gets its check file. A key that does not open them stops the start.
- **A key that cannot open the saved secrets** stops the start. The backend does not come up and logs: "The instance key (<source>) cannot open the saved secrets. Put back the right key, or run secret-key.js forget to clear the secrets this key cannot open". `<source>` is `SECRET_KEY` or the path of the key file. The same check covers the password in `database.json`.
- **A missing key file** with saved secrets stops the start: "The instance key file <path> is missing and saved secrets exist. Put back the key file, or run secret-key.js forget to clear the saved secrets".
- **A missing key file** with a check file but no saved secret stops the start too, since the check file shows that a key was in use: "The instance key file <path> is missing. No saved secret needs it, but the check file <path> shows a key was in use: put back the key file, or run secret-key.js forget to make a new key". `forget` then has nothing to clear: it makes a new key file and check file, and the next start passes.
- **An old `SECRET_KEY` after a rotation** stops the start with "The instance key (SECRET_KEY) cannot open the saved secrets: a key rotation finished. Set the SECRET_KEY variable to the new key and recreate the container".
- **A rotation that stopped halfway** is finished or undone, see [Security](Security#rotating-the-key). The log says "Finished an interrupted key rotation" or "Removed the files of an unfinished key rotation".

While the start is refused the container stays up, so `docker exec` works. The way out is in [Troubleshooting](Troubleshooting#the-instance-key-is-refused).

## NPMPRO_SECRET_KEY_FILE

`NPMPRO_SECRET_KEY_FILE` is the path of the instance key file. It is a startup variable without a field in the web UI, and without it the key file is `/data/npmpro/secret.key`. The file holds the 32 bytes of the key and has mode 600. Set the variable only to keep the key file outside the data folder. Keep the key file with your backups of the data: without it the sealed values cannot be read (see [Database](Database)). It is a path, not the file form of a secret: for the key itself use `SECRET_KEY_FILE` above. `SECRET_KEY` wins over it.

NPMpro named the file `/data/npmpro/dns-credentials.key` in earlier versions. At the first start it renames that file to `secret.key` and logs "Renamed the instance key dns-credentials.key to secret.key". A copy of `/data` with the old name works the same way. When both names exist with the same key, the old one is removed. When both exist with different keys, the start stops: "Both /data/npmpro/secret.key and /data/npmpro/dns-credentials.key exist and hold different keys. Keep the right one and remove the other". With `NPMPRO_SECRET_KEY_FILE` set nothing is renamed.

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

## Secrets from files

A Docker or Compose secret keeps a password out of `compose.yaml` and `docker inspect`: the secret is a file on the host that Compose mounts read-only at `/run/secrets/<name>`. For these variables NPMpro reads the value from a file when you set `<NAME>_FILE` to its path instead of `<NAME>`:

`DB_MYSQL_USER`, `DB_MYSQL_PASSWORD`, `DB_POSTGRES_USER`, `DB_POSTGRES_PASSWORD`, `INITIAL_ADMIN_EMAIL`, `INITIAL_ADMIN_PASSWORD`, `ACME_EMAIL`, `ACME_EAB_KID`, `ACME_EAB_HMAC_KEY`, `COOKIE_SECRET`, `SECRET_KEY`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `GEOIP_ACCOUNT_ID`, `GEOIP_LICENSE_KEY`, `CROWDSEC_API_KEY`, `SMTP_USERNAME`, `SMTP_PASSWORD`.

Other variables have no `_FILE` form. Example for `COOKIE_SECRET`: create the file once on the host, as root, readable only by root,

```sh
mkdir -p /opt/npmpro-secrets
(umask 077 && openssl rand -hex 32 > /opt/npmpro-secrets/cookie_secret)
```

and use it in `compose.yaml` (remove `COOKIE_SECRET` there), then recreate the container (`docker compose up -d`):

```yaml
services:
  npmpro:
    environment:
      - "COOKIE_SECRET_FILE=/run/secrets/cookie_secret"
    secrets:
      - cookie_secret
secrets:
  cookie_secret:
    file: /opt/npmpro-secrets/cookie_secret
```

How NPMpro reads the file:

- **Once at every start, as root**, before it switches to `PUID`/`PGID`. The container drops the capabilities it does not need (`cap_drop: ALL`), so root reads only files it owns or that its group or everyone may read: a host file owned by root with mode 600 or 400 works, and the `PUID` user needs no access. A file owned by another user with mode 600 cannot be read, unless the container has `DAC_OVERRIDE` (the `PUID` setup in `compose.yaml` adds it, and then root reads any file). The `PUID` processes keep no capabilities, so they cannot read a root-owned 600 or 400 file either way. Compose mounts the host file as it is, with its owner and mode.
- **The value is the whole file without its trailing newlines.** Nothing else is removed: spaces at the start or the end are part of the value.
- **Outside the data folder.** A `<NAME>_FILE` path inside the container's `/data` (`/opt/npmpro` on the host in the example `compose.yaml`), or a link that leads into it, is refused: the `PUID` user can change files there. Keep the host file outside that folder too (NPMpro gives everything in it to `PUID` at start), and point `<NAME>_FILE` at a file Docker mounts, such as a Compose secret under `/run/secrets` or a read-only bind mount: other container paths, `/run` included, can be changed by the `PUID` user between restarts.
- **These stop the start** with a message in `docker logs npmpro` that names the variable and the path, never the content: `<NAME>` and `<NAME>_FILE` both set (an empty `<NAME>=` does not count; check `compose.yaml` and `/opt/npmpro/.env`), a path that does not start with `/`, a path in the data folder, a missing file, a folder or other non-regular file, a file root cannot read, a file larger than 4096 bytes, an empty file, and a value with a line break or a carriage return inside (one line only; save the file with Unix line ends). Fix it, then restart the container (a fixed file) or recreate it (`docker compose up -d`, a fixed `compose.yaml`; a fixed `/opt/npmpro/.env` also needs a recreate).
- **The value then counts as the variable.** It goes through the same checks (for example the email format of `INITIAL_ADMIN_EMAIL`), the Environment page shows it as set, a setting it locks reads "Set by OIDC_CLIENT_SECRET" (the name without `_FILE`), and the API never returns it. The one exception is `ACME_EMAIL`: an email is not a secret, so it is stored with the instance's ACME account, returned to administrators by the ACME settings and kept in backups (the EAB keys are not).
- **A changed file applies at the next restart** (`docker restart npmpro`); recreating the container is not needed, unlike a changed variable.
- `docker inspect` shows only the path. A `docker exec` session sees `<NAME>_FILE`, not the value, and so do the prerun scripts, which run before the files are read. `ACME_EMAIL` and the EAB keys never reach certbot's command line: they go into a private config file that exists only while the account registers.

## Prerun scripts (expert option)

If you don't know what this is, ignore it. If you need to run scripts before NPMpro launches, put them under `/opt/npmpro/prerun/*.sh` (please add `#!/usr/bin/env sh` or `#!/usr/bin/env bash` to the top of the script). You need to create this folder yourself, and also set `ENABLE_PRERUN=true` in your `compose.yaml` (shown on the Environment page). The scripts run as root on every start, before the variables are checked, so they only run when root alone can change them: the folder and every script must be owned by root (`chown -R root:root /opt/npmpro/prerun`), not be links and not be writable by group or others; anything else is skipped with a message in the log. The image has `sh`, `bash`, `curl`, `jq`, `openssl` and `nano`; a tool that is not there can be installed with `apk add` in the script.

## Removed variables and upgrade notes

Variables that are not supported anymore, and what changed for installs that update, are on [Upgrade notes](Upgrade-notes).
