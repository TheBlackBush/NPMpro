# Troubleshooting

Find your symptom in the table, then read that section or page.

| Symptom as you see it | Page |
|---|---|
| The container stops or does not start | [The container stops at start](#the-container-stops-at-start) |
| The start log names the instance key, `SECRET_KEY` or a key file | [Troubleshooting: Instance key](Troubleshooting-Instance-key) |
| The start log says a database settings file cannot be used | [Database](Database#the-connection-file-and-the-way-back) |
| A database move fails, or you go back to an older image | [Database: move](Database#when-a-move-fails), [going back](Database#database-backup-and-restore) |
| The checks of a migration fail | [Upgrading from NPMplus](Upgrading-from-NPMplus#if-the-migration-checks-fail) |
| A saved setting does not apply | [A Settings change has no effect](#a-settings-change-has-no-effect) |
| A host shows "Config error" | [A host shows offline or "Config error"](#a-host-shows-offline-or-config-error) |
| A certificate request fails | [A certificate request or renewal fails](#a-certificate-request-or-renewal-fails) |
| The log says a certbot lineage has no certificate | [Certbot names a certificate that no longer exists](#certbot-names-a-certificate-that-no-longer-exists) |
| HTTP/3 is not used | [HTTP/3 does not work](#http3-does-not-work) |
| The logs show the same IP for every visitor | [Wrong client IPs](#the-logs-show-the-wrong-client-ips) |
| Visitors get 429 | [429 Too Many Requests](#visitors-get-429-too-many-requests) |
| I am signed out after every restart | [Signed out after every restart](#signed-out-after-every-restart) |
| OIDC sign-in fails with a message | [Authentication](Authentication#if-sign-in-fails) |
| I forgot a password or lost the second factor | [Authentication](Authentication#if-you-are-locked-out) |
| Locked out of the admin UI, or every host answers 403, with CrowdSec on | [CrowdSec: Troubleshooting](CrowdSec-Troubleshooting#locked-out-of-the-admin-ui) |
| CrowdSec says the API key is refused | [CrowdSec: Troubleshooting](CrowdSec-Troubleshooting#crowdsec-api-key-refused) |
| None of these | [Reporting a bug](#reporting-a-bug) |

## Where the logs are

- **Docker logs:** `docker logs npmpro` (add `-f` to follow). Start messages, backend messages and the nginx error log always go here.
- **Log files:** with Write log files on (Settings, Logs & monitoring, or `LOGROTATE=true`), nginx also writes `access.log`, `stream.log` and `error.log` to `/data/nginx/logs` (on the host `/opt/npmpro/nginx/logs` with the default volume). They are rotated daily. With traffic statistics on, `access.log` is written too.
- **Host configs:** `/data/nginx/<type>/<id>.conf`, for example `/data/nginx/proxy_host/3.conf`.

## The container stops at start

When a startup check fails, the container prints the reason (`docker logs npmpro`) and waits instead of starting. Common messages:

- **Port already in use:** another process holds 80, 443 or 81 (host networking or inside the container; in bridge mode Docker refuses to start). NPMpro waits, unhealthy, logs the port and holder (`nginx-run: waiting for port 443/tcp, in use by ...`) and starts once the port is free. **What to do:** stop the other service or change `HTTP_PORT`, `HTTPS_PORT` (port 81: `NPM_PORT`), then restart.
- **"All certbot certs have been copied, please remove the /etc/letsencrypt mountpoint and redeploy ..."**: the migration copied the certificates and waits. **What to do:** remove the `/etc/letsencrypt` mount from `compose.yaml` and recreate the container.
- **"Copying /etc/letsencrypt to /data/tls/certbot failed ..."**: **What to do:** fix the cause named above it (free space, file owner), keep the mount and restart.
- **"/data is not mounted! Check your compose.yaml."** **What to do:** add the `/data` volume.
- **"TZ is invalid."**: **What to do:** use a "TZ identifier" such as `Europe/Berlin`, or remove `TZ` and set it in Settings, Advanced.
- **"... env is not supported"** or **"... is replaced by ..."**: you set a variable that was removed. **What to do:** remove it and use its replacement, see [Variables that were removed](Upgrade-notes#variables-that-were-removed).
- **"... needs to be true or false"**, **"... needs to be a number"** and similar: invalid value. **What to do:** use a value `compose.yaml` lists.
- **"This docker container must be run as root, do not specify a user. Please use PUID/PGID instead."** **What to do:** remove `user:` from the service.
- **"You need to recreate the NPMpro container after changing the .env file ..."**: you changed `/data/.env`. **What to do:** run `docker compose up -d --force-recreate`.
- **"The ACME_PROFILE seems to be not supported by the ACME_SERVER."**: your ACME server does not offer that profile. **What to do:** change or remove `ACME_PROFILE`.

### Permission and capability messages

- **"The nginx workers run as root: add the SETUID and CHOWN capabilities ..."**: the container lacks `SETUID`, `SETGID` or `CHOWN`. **What to do:** add them under `cap_add` and recreate the container.
- **Database and foreign data folder messages:** [Database](Database#error-messages), [NPMplus](Upgrading-from-NPMplus), [Nginx Proxy Manager](Migrating-from-Nginx-Proxy-Manager).
- **PUID/PGID:** `PGID` without `PUID` stops the start. A foreign data folder is taken over by default; the start stops only when it cannot be. **What to do:** `chown root:root` it, or set `PUID` and uncomment `FOWNER` and `DAC_OVERRIDE` in `cap_add`.
- **"/data/.env must be owned by root ..."**: **What to do:** run `chown root:root /opt/npmpro/.env && chmod 600 /opt/npmpro/.env` on the host (with your data folder) and recreate the container. Or move the variables into `environment:` or `env_file:` in `compose.yaml` and delete the file.
- **"Skipping the prerun scripts ..."**: the prerun folder and its scripts must be owned by root and not writable by group or others. **What to do:** `chown -R root:root /opt/npmpro/prerun && chmod -R go-w /opt/npmpro/prerun`.
- **`NGINX_QUIC_BPF=true`** needs more capabilities. **What to do:** add `BPF`, `PERFMON` and `NET_ADMIN` under `cap_add`.

## A Settings change has no effect

An environment variable overrides a value saved in Settings.

- The start-up line "Saved settings hidden by environment variables" in `docker logs npmpro` and the Settings card name the variable.

**What to do:** change or remove the variable in `compose.yaml`, then restart.

## nginx stopped but the container runs

NPMpro restarts nginx by itself when its master process died; the health check fails until it runs. **What to do:** if it keeps dying, read the nginx error log in `docker logs npmpro`.

## A host shows offline or "Config error"

NPMpro tests every nginx config it writes. A failing host gets a red "Config error" status (click it for the nginx message); nginx keeps serving the others.

- The usual cause is custom or advanced config of that host (or a custom location).
- If the formatter fails on non-standard custom config, turn off Format nginx configs (Settings, Advanced).
- **Forward authentication: no upstream for `<Provider>`:** set the default upstream for that provider in Settings, Forward authentication, or the host's own upstream, see [Forward authentication](Forward-Authentication).

**What to do:** fix the cause, then retry the config of the host, see [Usage: Hosts](Usage-Hosts#retry-a-failed-host).

## A certificate request or renewal fails

- **HTTP challenge:** the domain must resolve to your public IP and port 80 must reach NPMpro (see the reachability check in the certificate dialog). With `DISABLE_HTTP=true` or a changed `HTTP_PORT` use the DNS challenge instead. A custom location with exactly the path `/.well-known/acme-challenge/` and the type empty or `^~` passes the challenges to its target, so NPMpro's own request fails: see [Host options](Host-options).
- **DNS challenge:** check the provider's credentials (some need a token that can write to the zone) and give DNS time to update (Propagation Seconds in the dialog).
- **ACME profile** (checked on save in Settings, Certificates & TLS): "The ACME server does not offer this profile" means it is not available there; "Could not check the ACME server profiles" means the server was not reachable.
- **Must-Staple:** Let's Encrypt refuses Must-Staple requests: turn OCSP Must-Staple off.
- **Rate limits:** after many failed attempts wait, see https://letsencrypt.org/docs/rate-limits/.
- **Other CAs:** ZeroSSL needs an email (NPMpro fetches the EAB pair); Google Trust Services needs an email and an EAB key ID and HMAC key (`gcloud publicca external-account-key create`). Enter them in Settings, Certificates & TLS, ACME account (Connect), or set the `ACME_*` variables. A failed registration shows the CA's message on the account card: **Try again** retries, **Change** corrects the values.
- **Editing the domain names fails:** the certificate is requested again, so the same causes apply; it keeps its old names.

**What to do:** work through the list for your challenge type, then read the certbot output in `docker logs npmpro`.

## Certbot names a certificate that no longer exists

The log shows `Certbot lineage npm-<id> has no certificate and is no longer renewed`. This is normal after a certificate was deleted: NPMpro moves its renewal file to `/data/tls/certbot/renewal-orphans/`, so it does not count against your CA's rate limits.

- Moving the file back does not help: the next run moves it again.
- Nothing moves during a restore or database move, or when the certificate list is unreadable.
- The moved file can be deleted, and `/data/tls/certbot/live/npm-<id>` and `archive/npm-<id>` too, once nothing outside NPMpro uses them.

**What to do:** to serve the domain again, create a new certificate in NPMpro (new id, own lineage). With no certificate at all NPMpro moves nothing and logs `Orphan certbot lineages not checked`: create a certificate first, or move those files yourself.

## HTTP/3 does not work

**What to do:** check:

- Expose the https port over udp too (443/udp); with `network_mode: host` this is a firewall or router question.
- Turn on HTTP/3 Support for the host.
- HTTP/3 is off when `DISABLE_H3_QUIC=true` or when the https listener uses the proxy protocol (`LISTEN_PROXY_PROTOCOL` or `LISTEN_PROXY_PROTOCOL_HTTPS`).
- Browsers use HTTP/3 after a first HTTP/2 connection: reload once.

## The logs show the wrong client IPs

Behind another proxy, load balancer or tunnel, nginx sees only that proxy's IP until you trust it.

**What to do:**

- Add the proxy's IP or range to Trusted proxy IPs in Settings, Network (or `TRUST_IP`).
- Behind Cloudflare, turn on Trust Cloudflare (Settings, Network, or `TRUST_CLOUDFLARE=true`) after reading the [notes on Cloudflare](Security-Network-and-TLS#cloudflare-checklist).
- A proxy that sends the PROXY protocol needs `LISTEN_PROXY_PROTOCOL` (or its `_HTTP` / `_HTTPS` variant).

## Visitors get 429 Too Many Requests

The visitor exceeded the host's rate limit. The zone name in the error log line names the host (`npmpro_rl_proxy_5` is proxy host 5), see [Rate limiting](Rate-limiting#names-in-the-log).

**What to do:**

- Raise the rate or the burst of the host.
- Add the address to the host's exclusions if one client is allowed more.
- If everyone is limited at once, set [Trusted proxy IPs](#the-logs-show-the-wrong-client-ips).
- Turn on dry run to see who would be limited.

## Signed out after every restart

This happens when the data folder is not kept or `cookie-secret` in it cannot be written.

**What to do:** mount `/data` as a volume that survives a recreate, or set `COOKIE_SECRET` to a long random string in `compose.yaml` and recreate the container. [Configuration](Configuration#cookie_secret) shows how to generate one.

## Reporting a bug

Questions: [Discussions](https://github.com/TheBlackBush/NPMpro/discussions). Bugs: open an [issue](https://github.com/TheBlackBush/NPMpro/issues) with:

- the image tag (or the version in the footer of the web UI)
- what you did and what you expected
- the relevant part of `docker logs npmpro` (remove what you do not want to share)
- your `compose.yaml` without secrets
