<!-- wiki-check: long -->
# Upgrade notes

What to check or do when you update NPMpro, and the variables that are not supported anymore. Taking over an existing data volume: [Upgrading from NPMplus](Upgrading-from-NPMplus). Moving from the original project: [Migrating from Nginx Proxy Manager](Migrating-from-Nginx-Proxy-Manager).

- [Before you upgrade](#before-you-upgrade)
- [Variables that were removed](#variables-that-were-removed)
- [Security and access](#security-and-access)
- [Hosts and traffic](#hosts-and-traffic)
- [Data and operations](#data-and-operations)
- [Image and variables](#image-and-variables)

## Before you upgrade

Host configs are rewritten at the first start whenever a template or an environment value changed. The log says "At least one env or the template version changed, all hosts will be regenerated", and the entries below say nothing more about it. Read this page and the [changelog](https://github.com/TheBlackBush/NPMpro/blob/develop/CHANGELOG.md) before you pull a new image.

On SQLite, NPMpro copies the database to `/data/backups/database` before pending database migrations run (files named `database-<time>-v<version>.sqlite`). The newest 5 are kept, plus the one copy taken before the conversion of an older develop image database (`develop-conversion-...`), which is never removed automatically. A copy holds the secrets the database held at that time, so treat the folder like the database. On MySQL, MariaDB and PostgreSQL no copy is made: take your own backup.

To go back to the previous image, follow the steps in [Database backup and restore](Database#database-backup-and-restore) with the copy you want.

## Variables that were removed

These variables are not supported anymore. If one is set, the container prints the message in its log and does not start NPMpro. Remove it (and use the replacement if there is one):

| Variable | Replacement |
|---|---|
| `NPM_DISABLE_IPV6` | `DISABLE_IPV6`, which now also turns off IPv6 for the web UI |
| `GOA_DISABLE_IPV6`, `GOA_PORT`, `GOA_IPV4_BINDING`, `GOA_IPV6_BINDING`, `GOA_LISTEN_LOCALHOST` | none: GoAccess is served under `/goaccess` of the web UI |
| `NIBEP`, `GOAIWSP` | none: NPMpro uses a unix socket |
| `IPRT` | none: NPMpro only updates and reloads when needed |
| `NGINX_HSTS_SUBDMAINS`, `NGINX_HSTS_SUBDOMAINS` | the HSTS subdomains option of each host in the web UI |
| `HTTP3_ALT_SVC_PORT` | none: the request port (443 when empty) is used |
| `NGINX_LOAD_FANCYINDEX_MODULE` | none: the module is always loaded |
| `NGINX_LOAD_OPENTELEMETRY_MODULE`, `NGINX_LOAD_GEOIP_MODULE`, `NGINX_LOAD_OPENAPPSEC_ATTACHMENT_MODULE` | none: the module was removed |
| `NGINX_LOAD_GEOIP2_MODULE` | none: the geoip module replaced it and is always loaded, see [Geoblocking](Security-Geoblocking#geoblocking) for the new config |
| `FULLCLEAN`, `NGINX_DISABLE_PROXY_BUFFERING`, `NGINX_404_REDIRECT`, `AUTH_REQUEST_AUTHENTIK_DOMAIN`, `AUTH_REQUEST_TINYAUTH_DOMAIN` | none |
| `SKIP_IP_RANGES`, `IP_RANGES_FETCH_ENABLED` | `TRUST_CLOUDFLARE` (or Trust Cloudflare in Settings, Network) |
| `CRT` | `CERTBOT_RUN_INTERVAL` (or Renewal check interval in Settings, Certificates & TLS) |
| `LE_SERVER`, `LE_STAGING` | `ACME_SERVER` |
| `NPM_ADMIN_PORT` | `NPM_PORT` |
| `DB_SQLITE_FILE` | none: the database has to be `/data/npmpro/database.sqlite` |
| `X_FRAME_OPTIONS` | the X-Frame-Options option of each host in the web UI |
| `DISABLE_RESOLVER`, `DEBUG`, `SKIP_CERTBOT_OWNERSHIP` | none |

## Security and access

- **Staying signed in without `COOKIE_SECRET`:** an install without it now makes the cookie secret once and keeps it in `/data/npmpro/cookie-secret`. Everyone signs in once more after this update; from then on a restart, recreate or upgrade keeps them signed in. A set `COOKIE_SECRET` still wins.
- **Headers from clients:** forwarding, client address and forward authentication identity headers that a client sends itself (`Forwarded`, `X-Forwarded-Port`, `CF-Connecting-IP`, `Remote-User` and the others in [Headers from clients](Security-Network-and-TLS#headers-from-clients)) no longer reach upstreams, PHP or forward authentication providers, and `X-Forwarded-For`, `X-Real-IP`, `X-Forwarded-Proto` and `X-Forwarded-Host` always carry NPMpro's values. An auth proxy in front of NPMpro that passes `Remote-User` on purpose needs `CLEAR_CLIENT_HEADERS=false`. With CrowdSec AppSec on, a `server_rewrite_by_lua*` of your own in `http_top.conf` or `http.conf` makes nginx refuse the config while the bouncer is on, and one in a server replaces NPMpro's there: see [AppSec and your hosts](CrowdSec-Protection#appsec-and-your-hosts).
- **X-Forwarded-Proto:** only a proxy in Trusted proxy IPs (or Cloudflare with Trust Cloudflare) decides it now, and Force HTTPS, HSTS and redirection hosts with Scheme "keep" follow it.
- **API tokens** can no longer change settings that send a secret or decide where requests go (CrowdSec, GeoIP, the ACME server, resolvers, backups with secrets, the backup schedule passphrase), and token reads return null for email addresses, names and account ids: use a signed-in session. See [API tokens and MCP](API-tokens-and-MCP).
- **Custom nginx config is for administrators:** only administrators can set or change it on a host (Advanced tab, `location /` block, custom locations, streams), because it runs with the rights of nginx. Other users see a stored value read-only and can keep it on save. Anyone with the manage permission could set it before, so review the custom nginx config of hosts owned by other users. See [Host options](Host-options).
- **Admin-only targets and names:** users who are not administrators can no longer set a unix socket (`unix:...`) as a forward host or redirection target, a `$` in a forward host, or a domain name that is a regular expression (starting with `~`). Values an administrator stored stay.
- **Access lists:** a host with several access lists ends with `allow all` only when every list on it does. A list without IP rules (users only) or with another last rule makes it `deny all`: such a host may refuse visitors it let in before. A list whose only IP rule is `deny all` left the host open to everyone; it now refuses every visitor (users with Satisfy any still get in with their password). Hand-written geoblocking: [Moving from a hand-written geoblocking config](Security-Geoblocking#moving-from-a-hand-written-geoblocking-config).
- **Pass Auth to Upstream with several access lists:** the Authorization header reaches the upstream only when every list with users has it on.
- **Certificate reachability test:** it now needs the manage permission for certificates, so a user who ran it without that permission loses it until an administrator grants it.
- **Forward authentication upstreams** may not contain whitespace or any of `; { } # " ' $ \`. A saved upstream that does keeps working but fails validation at the next edit: correct it then. The same rule stops the container when an `AUTH_REQUEST_*_UPSTREAM` variable breaks it.
- **Forward authentication without an upstream:** a proxy host or location that uses a provider with no upstream, or a host and its locations with two different upstreams for one provider, is refused at its next save: set one upstream. See [Forward authentication](Forward-Authentication).
- **OIDC linked identities:** each user is linked to the OIDC identity that signs in as them, at their next OIDC sign-in. After that, a sign-in with the same email address but another provider account is refused until an administrator uses Unlink OIDC under Users. See [Authentication](Authentication#linked-identities).
- **CrowdSec API key refused:** a key both AppSec and the LAPI refuse no longer blocks requests when the failure action is deny: they pass without bans and without the AppSec check, and the key is reported as refused. Fix the key: [CrowdSec: Troubleshooting](CrowdSec-Troubleshooting#crowdsec-api-key-refused).
- **CrowdSec settings in the web UI:** the bouncer is set up under Settings, CrowdSec. On the first start your hand-edited `/data/crowdsec/crowdsec.conf` (and `crowdsec.conf.local`) is imported into the settings and kept as `crowdsec.conf.before-settings` (and `crowdsec.conf.local.before-settings`); a backup from before this version with `crowdsec/crowdsec.conf` is imported the same way on restore. The bouncer file is now `/data/npmpro/crowdsec.conf`, written only by NPMpro: edit the settings in the UI, hand edits of the file are overwritten. Check the start log: `CrowdSec: keys not taken over from the old file: ...` names keys that have no setting (such as `CACHE_SIZE`, `STREAM_REQUEST_TIMEOUT`, `CAPTCHA_RET_CODE`), and `CrowdSec: invalid values replaced by the defaults: ...` names values to set again under Settings, CrowdSec. See [CrowdSec](CrowdSec).
- **Admin UI and CrowdSec:** the old switch for leaving the admin UI out is now a choice (Checked like every host, Bans only, Left out). Installs that had the switch on move to **Bans only**: banned IPs now get the ban page on the admin UI too, AppSec stays off there. Choose **Left out** to keep the old behaviour. New installs and installs moved from a hand-edited `crowdsec.conf` start on Bans only; an install that already had CrowdSec settings keeps its choice. Locked out: [Locked out of the admin UI](CrowdSec-Troubleshooting#locked-out-of-the-admin-ui). The API field `admin_ui_excluded` is replaced by `admin_ui` (`checked`, `bans` or `out`).
- **AppSec requests:** the AppSec now sees the client's HTTP version, which may change which rules match over HTTP/2 or HTTP/3, and the request id. The alert context for the request id needs CrowdSec 1.6.4 or newer; 1.6.3 and older refuse to start with it ([Find the request of an AppSec event](CrowdSec-Protection#find-the-request-of-an-appsec-event)). A location of your own in a custom config with its own `proxy_pass` and without `include proxy-headers.conf;` passes a client-sent `X-Npmpro-Request-Id` on: add the line from [AppSec and your hosts](CrowdSec-Protection#appsec-and-your-hosts).
- **oauth2-proxy auth check:** NPMpro adds the query you set to `/oauth2/auth` (nothing is added while it is empty). A filter in front of oauth2-proxy that matches the exact URL `/oauth2/auth` must allow the query. See [oauth2-proxy](Forward-Authentication-Providers#groups-and-addresses-per-host).
- **Geoblocking on plain HTTP:** a Force HTTPS host whose every location uses the same country list refuses a blocked visitor on plain HTTP (403 page or 444) instead of redirecting to HTTPS. A monitor or link checker in a blocked country that expects the redirect gets the refusal. See [Country rules in access lists](Security-Geoblocking#country-rules-in-access-lists).

## Hosts and traffic

- **Landing pages:** NPMpro now shows its own pages (Settings, Landing pages, which replaced Default Site), see [Landing pages](Landing-pages). On an existing install:
  - Every proxy host shows the **Site unavailable page** for 502, 503 and 504, also for the upstream's own 503 and an app's own error body. Choose **The upstream's own error** in the host's Pages tab to keep those. An upstream's own 401, 403 and 404 pass through unless you choose a 404 page.
  - Hosts with an access list and no forward authentication show the **Access denied page** instead of nginx's plain 401 or 403; choose **nginx's plain page** in the access list to keep the old answer.
  - An edited `/data/crowdsec/ban.html` or `captcha.html` is now the custom ban or captcha page, and the file is kept as `ban.html.before-pages` (`captcha.html.before-pages`).
  - On MySQL or MariaDB, several large custom pages are one database row: raise `max_allowed_packet` if a save is refused.
- **ACME challenges and regex locations:** NPMpro's built-in locations `/.well-known/acme-challenge/`, `/.within.website/`, `/oauth2/` and `/outpost.goauthentik.io` now take priority over regex locations (type `~` or `~*`, the Advanced tab or a `custom_nginx` file), so a `~ /\.` rule that blocks dot files no longer breaks challenge renewals. A custom location with exactly `/.well-known/acme-challenge/` (type empty or `^~`) now replaces NPMpro's own and passes the challenges to its target; before, it made the host fail with a duplicate location. If a regex location sent the challenges to your upstream, replace it with such a location (then NPMpro's own HTTP challenge for that host fails, see [Host options](Host-options#acme-challenges-and-custom-locations)).
- **Streams:** a new or changed stream cannot use a port NPMpro listens on (`HTTP_PORT`, `HTTPS_PORT`, `NPM_PORT`) or a range wider than 1000 ports, and its forwarding port must be empty, `$server_port` or 1 to 65535. A second enabled stream on the same incoming port (or an overlapping range) and protocol is refused when you save or enable it; TCP and UDP may share a port. Values already stored stay until you change them. A merge or page import refuses such a stream; a full restore does not check it.
- **DNS resolver:** the nginx resolver is a setting now (Settings, nginx, DNS resolver, or `NGINX_RESOLVER*`); the default is the old line, so nothing changes until you set it. The line moved to `/data/npmpro/nginx/resolver.conf`: a custom `http.conf` or `stream.conf` must not add a second `resolver` line. Addresses you set replace the container's own resolvers, so a name only the container's resolver knows (another container on a Docker network, 127.0.0.11) is no longer found unless one of your addresses answers it. See [DNS resolver](Configuration-Settings-table#dns-resolver).
- **`LOGROTATE` and `GOA` no longer turn on traffic statistics.** If you relied on `LOGROTATE=true` (or GoAccess) for the Monitoring page, set `TRAFFIC_STATS=true` or switch Traffic statistics on once under Settings, Logs & monitoring. The statistics stored so far are kept.
- **Workers are not pinned to CPUs** by default anymore: turn on Pin workers to CPUs (Settings, nginx, or `NGINX_CPU_AFFINITY`) if you want it.
- **Response buffering:** the Disable Response Buffering switch of proxy hosts and custom locations is now Response buffering with six modes. A switch that was on became Off (auto), a switch that was off became On (auto), so nginx gets the same lines; host configs are written again at the first start. Backups made before this version restore and merge the same way. API clients send `npmpro_proxy_response_buffering` as `on_auto`, `on_forced`, `ram_only_auto`, `ram_only_forced`, `off_auto` or `off_forced`; `true` and `false` are refused. See [Host options](Host-options#behaviour).

## Data and operations

- **PostgreSQL:** a database move needs PostgreSQL 15 or newer and refuses 13 and 14. An instance already running on 13 or 14 through `DB_POSTGRES_*` still starts; move it, see [Database](Database#moving-postgresql-to-a-new-major-version).
- **Instance key:** `/data/npmpro/dns-credentials.key` is renamed to `secret.key` at the first start (a copy of /data with the old name still works). Start-up now refuses a key that cannot open the saved secrets instead of creating a new one: see [Troubleshooting: Instance key](Troubleshooting-Instance-key#the-instance-key-is-refused).
- **Unknown migrations:** a database from a newer version, which lists migrations this version does not have, stops the start with a message that names them, before anything changes. To go back, restore a copy ([Before you upgrade](#before-you-upgrade)).
- **Error log level:** with Write log files on, `error.log` on disk is written at level `warn` instead of `info`, like the docker logs: check a parser or log shipper that needs `info` lines.
- **CrowdSec keeps the log files on.** While CrowdSec is enabled, Write log files is on and locked, and the access, error and stream logs are written to `/data/nginx/logs` even with `LOGROTATE=false`. If the value you saved is off, the log files stop at the next restart after you turn CrowdSec off.
- **CrowdSec bouncer name:** the bouncer reports itself to CrowdSec as `crowdsec-npmpro-bouncer`, so the Type column of `cscli bouncers list` changes. Its API key and the bans stay. A script should filter on the bouncer's name: the type is that of the last caller, and it switches to `npmpro` each time the NPMpro backend asks CrowdSec (about once a minute).
- **Log format** (`NGINX_LOG_FORMAT=classic|json` or Settings, Logs & monitoring): new installs write JSON; your install keeps classic, also after a database move. A restore with **Replace** brings the format of the backup, classic when it has none; a **Merge** changes the format only when you take the backup's Logs settings. To switch, set Log format to JSON, save and restart the container once if you use GoAccess. Tools that read only classic lines need `NGINX_LOG_FORMAT=classic` on a new install (set at its first start, it stays classic when you remove the variable later). Parsers of the classic line (hub item `ZoeyVid/npmplus-logs`) cannot read JSON; `TheBlackBush/npmpro-logs` (collection `TheBlackBush/npmpro`, acquisition `type: npmpro`) reads both, so with the old `ZoeyVid/npmplus` setup keep classic. Access log lines end with six more fields, stream lines with the stream id. See [CrowdSec: Log format](CrowdSec-Log-format#json-log-format-and-the-npmpro-parser).
- **GeoIP:** installs without MaxMind credentials now download DB-IP Lite (no account). If you feed the databases with the separate geoipupdate container and have no credentials in NPMpro, set `GEOIP_PROVIDER=maxmind` to keep using those files.
- **Two users with the same email address:** of two users whose addresses differ only in case or surrounding spaces, the one that signs in (an enabled user before a disabled one, then the lowest id) keeps the address at the first start, and the other gets `name+dup-<id>@domain`. The log names the ids ("shared an email address with another user").
- **DNS providers:** **Baidu** now talks to Baidu AI Cloud DNS: its credential keys must hold a Baidu AI Cloud AccessKeyId and SecretAccessKey for a zone on Baidu Cloud DNS (keys of the old Baidu Cloud Acceleration service do not work). The old Beget plugin is listed as **Beget (old plugin)** for certificates and credentials that already use it, which keep renewing. To move one to the new plugin, add a DNS credential for **Beget** (keys `dns_beget_plugin_username`, `dns_beget_plugin_password`), request a new certificate with it, then delete the old one.

## Image and variables

- **caddy redirect container:** the optional caddy container (`npmpro-caddy`, for `DISABLE_HTTP=true` setups) is no longer in the repository, so its build URL stops working. A running one keeps working; to drop it, set `DISABLE_HTTP=false` and turn on Force HTTPS on each host.
- **`PUID` and host networking:** nginx binds ports 80, 443 and 81 by itself (it keeps only `NET_BIND_SERVICE`), so a host `net.ipv4.ip_unprivileged_port_start` set only for NPMpro can go.
