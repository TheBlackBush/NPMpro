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
- After the fix, retry the config: **Retry config** in the host's row menu, **Retry** in the status tooltip, or **Retry all** on the dashboard tile or in a list filtered by Config error. A retry only writes the saved config again and tests it; see [Usage: Hosts](Usage-Hosts#retry-a-failed-host).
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

The host has a rate limit that the visitor exceeded, see [Rate limiting](Rate-limiting). The error log line names the host type and id: `limiting requests, excess: ... by zone "npmpro_rl_proxy_5"` is proxy host 5 (`redirection` and `dead` are redirection hosts and 404 hosts; a `_loc_<n>` suffix is a custom location with its own limit).

- Raise the rate or the burst of the host (the presets come with the host window).
- Add the address to the host's exclusions if one client (a monitor, an office) is allowed more.
- If everyone is limited at once, the host sees one shared address: set Trusted proxy IPs (Settings, Network) so nginx sees the real client IPs, see [The logs show the wrong client IPs](#the-logs-show-the-wrong-client-ips).
- Turn on dry run to see who would be limited without refusing anyone.

## Signed out after every restart

You are signed out at every restart only when the data folder is not kept or `cookie-secret` in it cannot be written (the start log says so). Keep the `/data` volume, or set `COOKIE_SECRET`.

**What to do:** mount `/data` as a volume that survives a recreate, or set `COOKIE_SECRET` to a long random string in `compose.yaml` and recreate the container. How to generate one is on the [Configuration](Configuration#cookie_secret) page.

## Password or MFA reset

```bash
docker exec -it npmpro password-reset.js USER_EMAIL [--disable-mfa]
```

The new password is read from stdin (leave it empty to keep the current one). `--disable-mfa` turns off two-factor authentication. This works only with the default SQLite file `/data/npmpro/database.sqlite`, not after a [database move](Database).

## Reporting a bug

Open an issue at https://github.com/TheBlackBush/NPMpro/issues with:

- the image tag (or the version in the footer of the web UI)
- what you did and what you expected
- the relevant part of `docker logs npmpro` (remove domains, IPs and keys you do not want to share)
- your `compose.yaml` without secrets
