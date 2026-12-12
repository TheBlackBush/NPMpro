# Troubleshooting

## Where the logs are

- **Docker logs:** `docker logs npmpro` (add `-f` to follow). Start messages, backend messages and the nginx error log (level `warn`) always go here.
- **Log files:** with Write log files on (Settings, Logs & monitoring, or `LOGROTATE=true`; CrowdSec turns it on and locks it while it is enabled), nginx also writes `access.log`, `stream.log` and `error.log` to `/data/nginx/logs` (on the host `/opt/npmpro/nginx/logs` with the default volume). They are rotated daily. With traffic statistics on, `access.log` is written too.
- **Host configs:** `/data/nginx/<type>/<id>.conf`, for example `/data/nginx/proxy_host/3.conf`.

## The container does not start

When a check fails at startup, the container prints the reason and then waits instead of starting. Read `docker logs npmpro`. The common ones:

- **"... env is not supported"** or **"... is replaced by ..."**: you set a variable that was removed. Remove it from `compose.yaml` (and use its replacement): see [Removed variables](Upgrade-notes#removed-variables).
- **"... needs to be true or false"**, **"... needs to be a number"** and similar: a variable has an invalid value. The compose file lists the allowed values.
- **"TZ is invalid."**: `TZ` is not a known time zone name. Use a "TZ identifier" such as `Europe/Berlin`, or remove `TZ` and set the time zone in Settings, Advanced.
- **"This docker container must be run as root, do not specify a user. Please use PUID/PGID instead."**: remove `user:` from the service.
- **"/data is not mounted! Check your compose.yaml."**: add the `/data` volume.
- **"You need to recreate the NPMpro container after changing the .env file ..."**: you changed `/data/.env`; run `docker compose up -d --force-recreate`.
- **"The ACME_PROFILE seems to be not supported by the ACME_SERVER."**: the profile set in `ACME_PROFILE` is not offered by your ACME server; change or remove it.
- **"The nginx workers run as root: add the SETUID and CHOWN capabilities ..."**: your `compose.yaml` is from before these became default; add `SETUID` and `CHOWN` under `cap_add` and recreate the container, so the internet-facing nginx workers run unprivileged.
- **PUID/PGID:** `PGID` without `PUID` is refused. With a non-root `PUID`, uncomment `FOWNER` and `DAC_OVERRIDE` in `cap_add` (`SETUID` and `CHOWN` are on by default). With `network_mode: host`, nginx binds ports below 1024 through `NET_BIND_SERVICE` (keep it in `cap_add`).
- **"/data/.env must be owned by root ..."**: the `.env` file in the data folder is read as root, so it must be a file only root can change. Run `chown root:root /opt/npmpro/.env && chmod 600 /opt/npmpro/.env` on the host (with your data folder), then recreate the container. Or move the variables into `environment:` or `env_file:` in `compose.yaml` and delete the file.
- **"Skipping the prerun scripts ..."**: the prerun folder and scripts must be owned by root and not writable by group or others: `chown -R root:root /opt/npmpro/prerun && chmod -R go-w /opt/npmpro/prerun`.
- **`NGINX_QUIC_BPF=true`** needs the `BPF`, `PERFMON` and `NET_ADMIN` capabilities.
- **Port already in use:** another service (or a second proxy) listens on 80, 443 or 81. Stop it, or change `HTTP_PORT`, `HTTPS_PORT` or `NPM_PORT`.

## A Settings change has no effect

An environment variable can hide a value you saved in Settings. The variable wins, so the saved value does not apply.

- Check the start-up line in `docker logs npmpro`. "Saved settings hidden by environment variables" names the variable and the setting.
- Or check the note on the Settings card: "A saved value is hidden by NAMES."
- Remove the variable from `compose.yaml`, or change it, then restart the container. The saved value applies again when the variable is removed.

## A host shows offline or "Config error"

NPMpro tests the nginx config whenever it writes one. If the test fails, the host's config is renamed to `<id>.conf.err`, the host gets a red "Config error" status (click it to see the nginx message), and nginx keeps running with the other hosts.

- The usual cause is custom or advanced config of that host (or a custom location). Fix it and save the host again.
- Without a message from nginx, check the nginx error log in the docker logs.
- If the formatter fails on non-standard custom config, turn off Format nginx configs in Settings, Advanced.
- After the fix, retry the config: **Retry config** in the host's row menu, **Retry** in the status tooltip, or **Retry all** on the dashboard tile or in a list filtered by Config error. A retry only writes the saved config again and tests it; see [Usage](Usage#retry-a-failed-host).
- **Forward authentication: no upstream for `<Provider>`** (Settings, Forward authentication): the host uses a forward authentication provider without an upstream of its own, and the default in Settings is empty. Set the default upstream for that provider, or the host's own upstream, then save or retry the host. Saving the forward authentication settings also retries the failed proxy hosts that use a provider whose default upstream is now set.

## A certificate request or renewal fails

- **HTTP challenge:** the domain must resolve to your public IP and port 80 must be forwarded to NPMpro. Use the reachability check in the certificate dialog. With `DISABLE_HTTP=true` or a changed `HTTP_PORT` the HTTP challenge may not work; use the DNS challenge instead. A custom location with exactly the path `/.well-known/acme-challenge/` and the type empty or `^~` on the host passes the challenges to its target, so NPMpro's own request fails: see [Host options](Host-options).
- **DNS challenge:** check the credentials of your provider and give DNS time to update (Propagation Seconds in the dialog). Some providers need a token with write access to the zone.
- **ACME profile:** when you save a profile in Settings, Certificates & TLS, NPMpro asks the ACME server. "The ACME server does not offer this profile" means it is not available there; "Could not check the ACME server profiles" means the server was not reachable.
- **Must-Staple:** Let's Encrypt refuses Must-Staple requests. Turn OCSP Must-Staple off with Let's Encrypt.
- **Rate limits:** Let's Encrypt limits how many certificates you can request; after many failed attempts wait before trying again. See https://letsencrypt.org/docs/rate-limits/.
- **Other CAs:** ZeroSSL needs an email (NPMpro fetches the EAB pair for it); Google Trust Services needs an email and an EAB key ID and HMAC key (`gcloud publicca external-account-key create`). Enter them in the Connect window of Settings, Certificates, ACME account, or set the `ACME_*` variables. A failed registration shows the CA's message on the account card (Show details); **Try again** retries, **Change** opens the window to correct the values.
- **Editing the domain names fails:** the certificate is requested again, so the same causes apply (challenge, DNS, rate limits). The window then shows the CA's message and the certificate keeps its old names.
- The backend log in `docker logs npmpro` has the certbot output.

## Certbot names a certificate that no longer exists

Before each renewal run NPMpro moves the renewal file of every certbot lineage without a certificate to
`/data/tls/certbot/renewal-orphans/` and logs one line per lineage:
`Certbot lineage npm-<id> has no certificate and is no longer renewed`. Certbot then no longer renews it, so it does not
count against the rate limits of your CA.

- Such a lineage does not come back. Moving the file back to `/data/tls/certbot/renewal/` does not help: the next run
  moves it again.
- To serve that domain again, create a new certificate in NPMpro. It gets a new id and its own lineage.
- The moved file can be deleted. So can `/data/tls/certbot/live/npm-<id>` and `/data/tls/certbot/archive/npm-<id>` of
  that id, once nothing outside NPMpro uses them; NPMpro leaves them in place.
- Nothing is moved while a restore or a database move runs, or when the certificate list cannot be read; the log says
  why at each run.
- When NPMpro has no certificate at all, nothing is moved either (an empty list looks like a database problem), and the
  log says so once per start: `Orphan certbot lineages not checked: no certificate rows were read while renewal files exist`.
  Delete or move the files of those lineages yourself, or create a certificate first.

## HTTP/3 does not work

- Expose the https port over udp too (443/udp). With `network_mode: host` this is a firewall or router question.
- Turn on HTTP/3 Support for the host.
- HTTP/3 is off when `DISABLE_H3_QUIC=true` or when the https listener uses the proxy protocol (`LISTEN_PROXY_PROTOCOL` or `LISTEN_PROXY_PROTOCOL_HTTPS`).
- Browsers switch to HTTP/3 only after a first connection over HTTP/2, so reload the page once.

## The logs show the wrong client IPs

If NPMpro sits behind another proxy, load balancer or tunnel, nginx only sees that proxy's IP until you trust it:

- Add the proxy's IP or range to Trusted proxy IPs in Settings, Network (or `TRUST_IP`).
- Behind Cloudflare, turn on Trust Cloudflare (Settings, Network, or `TRUST_CLOUDFLARE=true`), but read the [notes on Cloudflare](Security-Network-and-TLS#cloudflare-checklist) first.
- A proxy that sends the PROXY protocol needs `LISTEN_PROXY_PROTOCOL` (or the `_HTTP` / `_HTTPS` variant).

## Visitors get 429 Too Many Requests

The host has a rate limit that the visitor exceeded, see [Rate limiting per host](Host-options#rate-limiting). The error log line names the host type and id: `limiting requests, excess: ... by zone "npmpro_rl_proxy_5"` is proxy host 5 (`redirection` and `dead` are redirection hosts and 404 hosts; a `_loc_<n>` suffix is a custom location with its own limit).

- Raise the rate or the burst of the host (the presets come with the host window).
- Add the address to the host's exclusions if one client (a monitor, an office) is allowed more.
- If everyone is limited at once, the host sees one shared address: set Trusted proxy IPs (Settings, Network) so nginx sees the real client IPs, see [The logs show the wrong client IPs](#the-logs-show-the-wrong-client-ips).
- Turn on dry run to see who would be limited without refusing anyone.

## OIDC sign-in fails

The sign-in page shows an error code:

| Code | Meaning |
|---|---|
| `not_configured` | OIDC is not fully set up or not enabled |
| `provider_error` | the provider returned an error or could not be reached |
| `no_email` | the provider sent no email address |
| `email_not_verified` | the provider has not verified the email address and Require a verified email is on |
| `no_user` | no account with this email, and Create users on their first sign-in is off |
| `domain_not_allowed` | the email domain is not in the allowed domains |
| `user_disabled` | the account is disabled |
| `identity_mismatch` | the account is linked to another identity at the provider, see [Linked identities](Authentication#linked-identities) |
| `maintenance` | a database move is running, new accounts cannot be created |
| `wrong_address` | the sign-in started on another address than the Redirect domain, or took too long and its cookie expired: open NPMpro on the Redirect domain and sign in again |

Also check that the callback URL shown in Settings, Authentication is registered at the provider. If the issuer uses a self-signed certificate, `NODE_TLS_REJECT_UNAUTHORIZED=0` turns off certificate checks for every request of the backend, so use it only if there is no other way.

If password sign-in is turned off and OIDC does not work, set `OIDC_DISABLE_PASSWORD=false` and recreate the container.

## Signed out after every restart

You are signed out at every restart only when the data folder is not kept or `cookie-secret` in it cannot be written (the start log says so). Keep the `/data` volume, or set `COOKIE_SECRET`.

**What to do:** mount `/data` as a volume that survives a recreate, or set `COOKIE_SECRET` to a long random string in `compose.yaml` and recreate the container. How to generate one is on the [Configuration](Configuration#cookie_secret) page.

## Password or MFA reset

```bash
docker exec -it npmpro password-reset.js USER_EMAIL [--disable-mfa]
```

The new password is read from stdin (leave it empty to keep the current one). `--disable-mfa` turns off two-factor authentication. This works only with the default SQLite file `/data/npmpro/database.sqlite`, not after a [database move](Database).

## Database backup and restore

With SQLite, NPMpro copies the database to `/data/backups/database` before it runs database migrations (the newest 5 copies are kept). To go back to the previous image:

1. Stop the container.
2. Replace `/data/npmpro/database.sqlite` (after a move to SQLite: the file named in `/data/npmpro/database.json`) with the backup and remove the `-wal` and `-shm` files of the same name next to it (for example `database.sqlite-wal` and `database.sqlite-shm`).
3. Start the previous image.

For backups of your hosts, certificates, users and settings use Settings, Backup and restore (see [Backup and restore](Backup-and-restore)). For a copy of everything, stop the container and copy the whole data folder. It includes `/data/npmpro/secret.key`, which encrypts the saved DNS credentials, the OIDC client secret, the MaxMind license key and the unique visitor key (with `SECRET_KEY` the key is in your compose file or secret instead, keep it with your backups too). Without it the credentials, the client secret and the license key have to be entered again.

## The database settings file cannot be used

After a [database move](Database), NPMpro reads its connection from `/data/npmpro/database.json`. If that file is damaged or was edited by hand, NPMpro does not start and logs:

```
Could not use /data/npmpro/database.json: <reason>. Delete or rename it and restart NPMpro to start on the default SQLite database /data/npmpro/database.sqlite.
```

NPMpro never falls back to SQLite on its own. Either put back the right `database.json`, or rename it and restart to go back to the SQLite database as it was before the move. See [Database](Database#the-connection-file-and-the-way-back).

If the file is fine but its password cannot be opened, because the instance key is missing or is not the one that sealed it, the log shows the message of the instance key instead, see [The instance key is refused](#the-instance-key-is-refused). Put back the key that belongs to the file (they belong together).

## The instance key is refused

NPMpro checks at every start that the instance key opens the saved secrets (see [The start check](Instance-key#the-start-check)). When it does not, the backend does not start and `docker logs npmpro` shows one of these:

- `The instance key (<source>) cannot open the saved secrets. Put back the right key, or run secret-key.js forget to clear the secrets this key cannot open`, where `<source>` is `SECRET_KEY` or the path of the key file.
- `The instance key file <path> is missing and saved secrets exist. Put back the key file, or run secret-key.js forget to clear the saved secrets`.
- `The instance key file <path> is missing. No saved secret needs it, but the check file <path> shows a key was in use: put back the key file, or run secret-key.js forget to make a new key`: nothing is lost. `docker exec npmpro secret-key.js forget` makes a new key file and check file (it says so) and the next start passes.
- `The instance key (SECRET_KEY) cannot open the saved secrets: a key rotation finished. Set the SECRET_KEY variable to the new key and recreate the container`: you rotated a `SECRET_KEY` key and still start with the old one. Set the new key and recreate the container, nothing else is needed.
- `Both /data/npmpro/secret.key and /data/npmpro/dns-credentials.key exist and hold different keys. Keep the right one and remove the other`: a copy of an old data folder next to a newer one. Remove the file you do not want.
- `The SECRET_KEY variable (or the file SECRET_KEY_FILE names) must be standard base64 of exactly 32 bytes (openssl rand -base64 32)`: fix the value.

For the first three there are two ways out. `docker exec` works while the start is refused, so `docker exec npmpro secret-key.js status` shows where the key comes from and what it opens.

1. **Put back the right key.** Restore `/data/npmpro/secret.key` (or the file `NPMPRO_SECRET_KEY_FILE` names) from your backup of the data folder, or set the right `SECRET_KEY`, and restart the container. After a rotation the old key file is in `/data/npmpro/retired-keys/` as long as its `secret-key-<stamp>.json` backup or an instance backup made with it is kept. Nothing is lost.
2. **Forget the secrets the key cannot open**, for a key that is gone for good:

   ```bash
   docker exec -it npmpro secret-key.js forget
   ```

   It stops the backend, lists how many values of each kind it will clear, and asks you to type `forget` (`--yes` skips the question). It first writes `/data/backups/database/secret-key-<stamp>.json` with the values as they were, then clears every saved secret the key cannot open to the state a restore without secrets leaves: a saved secret is "not set", webhooks and Dynamic DNS records that need it are off, backup schedules with a stored passphrase are paused, saved two-factor secrets are removed (their users are listed in the audit log entry) and an ACME EAB pair is cleared. Values the key does open stay. It then writes the check file (and, when the key file was missing, a new key file) and starts the backend. Enter the cleared secrets again in the web UI. `forget` refuses when the password in `database.json` cannot be opened, because it cannot make a new database password: put back the right key, or rename `database.json` to go back to SQLite (see above) and run `forget` after that. With nothing to clear it asks nothing and writes no backup: with a key it writes the check file; with the key file missing it makes a new key file and check file when a check file was there (with none, the next start makes both). It then starts the backend.

## An interrupted key rotation

A rotation (`secret-key.js rotate`, see [Instance key](Instance-key#rotating-the-key)) that is killed or loses power leaves the files `secret.key.next`, `secret-key.check.next` and `database.json.next` next to the key file. The next start settles it, and the log says which:

- `Finished an interrupted key rotation`: the values had been changed, the rest of the rotation was done now. Nothing for you to do.
- `Removed the files of an unfinished key rotation`: the values had not been changed, the leftovers are gone and the old key stays.

The command refuses to run while such files exist: "The files of an interrupted key rotation exist. Restart the container so the start check finishes or discards it, then run this command again". With `SECRET_KEY`, a rotation that had been committed makes the start with the old key refuse ("a key rotation finished", above) and keeps the files until you start with the new key.

## Putting the old state back after a rotation

Use this only when a rotation or `forget` must be undone, for example when the new state is wrong. A `rotate` or `forget` that changes values writes `/data/backups/database/secret-key-<stamp>.json` (mode 600) first (one that is refused or has nothing to clear writes none). It is JSON with `key_id` (the id of the key that opened the values), `values` (each with `store`, `id`, `key` and the `ciphertext` as it was stored: `store` is a table name, or `setting:<id>` for a field of the setting with that id) and `database_json_password`. Only a rotation with a key file also keeps the old key as `/data/npmpro/retired-keys/<stamp>.key`, for as long as that JSON file is there (once it is deleted and no instance backup needs the key, NPMpro removes the key); after `forget`, or a rotation with `SECRET_KEY`, the old key is the one you must supply yourself. There is no command for the way back, it is done by hand with the container stopped:

1. Copy `retired-keys/<stamp>.key` over `secret.key` (mode 600; a key file rotation only) and delete `secret-key.check`, `secret.key.next`, `secret-key.check.next` and `database.json.next`. With `SECRET_KEY`, set it to the old key.
2. Write each `ciphertext` back into its row with SQL: the column named by `key` of the table `store`, in the row `id`; for `setting:<id>` the field `key` inside the `meta` JSON of the setting `id`. Write `database_json_password` back as the `password` of `database.json`.
3. Start the container. The check file is made again from the old key.

Make a copy of the database and of the data folder first.

## A database move fails

The move window names the step that stopped and NPMpro keeps running on the database it was using. Check:

- **"The target database is not empty":** a move only starts on an empty database. A failed earlier move leaves its tables and rows on the target: drop and recreate the target database, then try again.
- **"The database server is too old":** NPMpro needs MySQL 8.0, MariaDB 10.6 or PostgreSQL 15 or newer.
- **"The user cannot create and drop tables in the target database":** grant the user these rights on the target database.
- **"Could not connect to the target database"** or **"The database did not answer within 10 seconds":** check host, port, user, password and TLS, and that the server is reachable from the NPMpro container.
- **"Changes that started before the database move are still running"** or **"A background task that writes to the database is still running":** try again a moment later.

`docker logs npmpro` has the details. See [Database](Database#when-a-move-fails).

## NPMplus migration checks fail

When NPMpro takes over an NPMplus volume, it checks the copy of `/data/npmplus` before it uses it. If a check fails, the container waits and the log says why; `/data/npmplus` stays unchanged.

- If both `/data/npmplus` and `/data/npmpro` exist and `/data/npmplus/database.sqlite` is newer, NPMpro does not choose: move the folder you do not want out of `/data` and start again.
- The move needs free space of the size of `/data/npmplus` plus 10%; otherwise it stops with "not enough free space".

See [Upgrading from NPMplus](Upgrading-from-NPMplus).

## CrowdSec API key refused

CrowdSec no longer accepts the bouncer's API key, for example after `cscli bouncers delete npmpro`: the LAPI answers NPMpro's requests with HTTP 401 or 403. Settings, CrowdSec shows **API key refused by CrowdSec** with that status, the dashboard shows a warning named **CrowdSec API key refused**, and nginx logs one AppSec line per minute (`AppSec refused the API key (HTTP 401) and the LAPI refuses it too`). Requests pass without bans and without the AppSec check until the key is fixed; nothing is locked out.

If only AppSec answers 401 and the LAPI takes the key, Settings, CrowdSec shows **AppSec answered HTTP 401** instead, and nginx logs `AppSec answered 401 without a refusal confirmed by the LAPI`. AppSec could not check the key with its own LAPI (a slow, stopped or failing LAPI behind AppSec, or an AppSec that talks to another LAPI). Requests then follow **When AppSec cannot be reached**: with **Deny the request** they are refused. Check the AppSec and LAPI logs of CrowdSec (`docker logs crowdsec`), and that AppSec and the LAPI are the same CrowdSec.

Fix the key where NPMpro reads it:

- In Settings, CrowdSec: create a new key with `docker exec crowdsec cscli bouncers add npmpro`, enter it under **API key** and save. **Test connection** checks the key without saving.
- If `CROWDSEC_API_KEY` is set on the NPMpro container, it wins over the field: put the new key in the variable and recreate the container.

## Reporting a bug

Open an issue at https://github.com/TheBlackBush/NPMpro/issues with:

- the image tag (or the version in the footer of the web UI)
- what you did and what you expected
- the relevant part of `docker logs npmpro` (remove domains, IPs and keys you do not want to share)
- your `compose.yaml` without secrets
