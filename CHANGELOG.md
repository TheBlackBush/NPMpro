# Changelog

All notable changes to NPMpro are listed here. The layout follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Each release takes its section
below as its release notes.

## [Unreleased]

### Added

- **Instance key:** SECRET_KEY / SECRET_KEY_FILE keep the key out of /data; secret-key.js shows, rotates and forgets it; start-up refuses a key that cannot open the saved secrets.
- **Hosts:** rate limiting per client IP for proxy hosts (with their custom locations), redirection hosts and 404 hosts: rate, burst, excess handling, 429 or 503, dry run, exclusions; refused requests feed the CrowdSec scenario nginx-req-limit-exceeded.
- **Hosts:** a Rate limit card on the Advanced tab of the proxy, redirection and 404 host windows with presets, a rate limit part per custom location and a list badge.
- **Hosts:** response buffering with six modes (On, RAM only, Off, each auto or forced) on proxy hosts and on each custom location, in place of the Disable Response Buffering switch; existing hosts keep their behaviour, and backups from before map the switch to the modes (a merge skips a host whose value is no mode, a restore refuses such a file).
- **Hosts:** Redirect all HTTP to HTTPS (Settings, Network, or `REDIRECT_HTTP_TO_HTTPS`): one switch, off by default, that redirects the HTTP visits of every host with a certificate, also where Force HTTPS is off; certificate challenges still answer on HTTP.
- **Streams:** a connection limit per client IP (TCP connections and UDP sessions) with a dry run.
- **Streams:** several servers per stream with round robin, least connections, hash on the client address or random two, and the same server options as proxy hosts.
- **Access lists:** country rules (allow only some countries or block some countries) checked by nginx before the IP and password rules, with an optional comment per rule; private and local addresses always pass, certificate challenges are never blocked.
- **Access lists:** a Countries tab with a searchable country picker, a comment per IP rule, country badges in the list and a warning when country rules have no database.
- **GeoIP:** DB-IP Lite as the default GeoIP provider (country and network databases, no account, CC BY 4.0); MaxMind GeoLite2 stays selectable, exactly one provider is active (`GEOIP_PROVIDER`, `GEOIP_DBIP_EDITIONS`).
- **Certificates:** a Warn before expiry setting (default 14 days, at most a third of a certificate's lifetime, so short-lived certificates no longer show as expiring all the time).
- **Notifications:** an event layer that detects certificate, host, backup, GeoIP, CrowdSec and Dynamic DNS problems and changes, the base of mail and webhook notifications.
- **Notifications:** mail through your SMTP server: Settings, Notifications with a test mail, a public URL for links and a mail language per user.
- **Notifications:** mail alerts for expiring certificates, failed renewals, host config errors, failed backups, GeoIP, CrowdSec and Dynamic DNS problems, with resolved mails and reminders.
- **Notifications:** signed webhooks (Standard Webhooks) for every event, with retries, a test, a delivery log and redelivery.
- **Authentication:** password reset by mail, off by default (Settings, Authentication), with a notice mail after every reset.
- **Users:** invite users by mail, and notice mails when a password, address or two-factor setting changes.
- **Users:** Allowed Proxy Hosts: a user who sees only created items can get single proxy hosts of other users, with the rights of the Proxy Hosts permission; lists from nginx-proxy-manager 2.17 work after the move.
- **Users:** a user who sees only created items sees only the domain names of the hosts of other users that use their certificate; a certificate or access list of another user on a host the user can open stays on it and shows only its basic details.
- **Users:** a user cannot change or delete an own access list, or replace an own client certificate CA, while it is on a host the user cannot open; an administrator can, and the owner can again once the list or CA is off that host.
- **DNS:** test a saved DNS credential, see where each host name points, clean up leftover ACME challenge records, and a CAA warning in the certificate windows and list.
- **DNS:** dynamic DNS: records under Certificates & DNS, Dynamic DNS keep names pointed at the instance's public IP (address records, or aliases such as a wildcard CNAME to one address record) with the saved Cloudflare, DigitalOcean, Hetzner Cloud and Gandi credentials, with Update now, Check now, history, backups and Settings, Dynamic DNS.
- **Dynamic DNS:** Keep all updated in the suggestions list adds a record for every suggested host name in one step, with a choice of IPv4, IPv6 or both.
- **Dynamic DNS:** a saved record is updated at once in the background; Delete can also delete the record at the provider (ticked for records NPMpro created).
- **DNS:** an opt-in option in the host windows to create a host's DNS record at the provider, kept current by dynamic DNS.
- **DNS:** dynamic DNS for OVH, deSEC, Porkbun and DuckDNS, presets for Namecheap, No-IP and Dynu, a custom HTTP updater for administrators, and suggestions of host names to keep updated.
- **DNS:** Domain Names fields suggest the DNS domains of your credentials and the names hosts and certificates use, and the DNS challenge suggests the credential whose domains cover the names.
- **DNS:** DNS credentials know the domains (zones) they manage: a Domains tab under Certificates & DNS, a Domains line in the credential window, and domains in backups.
- **DNS:** fetch the domains of a Cloudflare, DigitalOcean, Hetzner Cloud, Gandi, OVH, PowerDNS, Linode, Vultr, deSEC, bunny.net,
  Porkbun, IONOS or GoDaddy (old plugin) credential from the provider.
- **DNS:** Merge DNS credentials: **Merge into...** in the row menu moves the certificates, Dynamic DNS records and domains of a credential to another of the same provider and owner; the list shows which credentials hold the same key.
- **Certificates:** the ACME account in Settings, Certificates & TLS as a connection: a status card (Connected, Waiting, Failed or Not
  connected) with Change, Try again and Connect, and a Connect window for the CA (Let's Encrypt, ZeroSSL, Google Trust
  Services or a directory URL), email and EAB keys; Replace account is a button next to Change. The ACME profile is a
  list of the profiles the CA offers. A set `ACME_*` variable locks its field.
- **Certificates:** request a certificate from another CA than the instance default (administrators add CAs under Other
  CAs in Settings, Certificates & TLS), see each certificate's CA in the list, and re-issue a certificate on another CA (the
  old certificate is revoked, except on a re-issue to Let's Encrypt staging, which the window warns about).
- **Certificates:** edit the domain names of an ACME certificate (Edit in its row); it is requested again under the same
  entry, the window warns about names hosts still use, and a failure changes nothing.
- **Hosts:** a one-line description on proxy, redirection and 404 hosts and up to 10 tags on every host type, shown in
  automatic brand colours picked from the tag's name, with a Tags filter and search in the lists.
- **Hosts:** a custom location with exactly `/.well-known/acme-challenge/` passes the ACME challenges to its own
  target.
- **Landing pages:** NPMpro's own pages in the visitor's language for a ban, a captcha, a 404, an upstream error, the
  default site, a refused access list, maintenance mode and a certificate problem; chosen in Settings, Landing pages,
  per proxy host (Pages tab), per 404 host and per access list, or pasted and uploaded as custom pages.
- **Certificates:** saved, reusable DNS credentials, stored encrypted and shared by several certificates.
- **Certificates:** a clear certificate request progress and the expiry shown on the dashboard and in the list.
- **Certificates:** the DNS providers ip-projects and the new Beget plugin; certbot 5.11.0.
- **Certificates:** the DNS provider Neostrada (not tested with a real Neostrada account).
- **Forward authentication:** oauth2-proxy's auth check takes allowed groups, emails or email domains per host or location from `$npmpro_oauth2proxy_query`, set in the custom nginx config.
- **Sign-in:** OIDC settings in the UI with automatic accounts, a login button with its own name, colour and icon, and
  a link between a user and one OIDC identity (Sign-in column, unlink).
- **Settings:** the runtime settings, the nginx core settings and the nginx module switches (njs, LDAP, NTLM, VTS) in
  the UI; a variable that is set wins and locks the setting, and the Environment page shows every value read-only.
- **CrowdSec:** the bouncer configuration in Settings with a connection test, the admin UI choice (Checked, Bans only,
  Left out) and a safe start when its files are broken.
- **CrowdSec:** log files for CrowdSec parsing: more access and stream log fields, a JSON log format, a TLS handshake
  log and a request id in AppSec alerts, for NPMpro's own CrowdSec parser and scenarios (the collection
  `TheBlackBush/npmpro` on the CrowdSec hub).
- **CrowdSec:** `scripts/crowdsec-npmpro.sh` installs NPMpro's parser, scenarios and alert context into the CrowdSec
  container as local items, for CrowdSec older than 1.8.2, whose hub has no NPMpro collection (`--remove` takes them out
  again).
- **Monitoring:** traffic and CrowdSec statistics in the UI, unique visitors (off by default, keyed hashes), traffic
  per host, recent requests and a world map; an off switch that deletes the stored statistics.
- **Monitoring:** clients on the local network (private, loopback, link-local and CGNAT addresses) show as Local network with a house icon in the Traffic tab, and the dashboard's top countries leave them out (needs a country database); traffic rows stored before stay Unknown.
- **Backup and restore:** encrypted backups with a choice of items, replace and merge restore, single items, page
  import and export, scheduled backups with retention, and database moves between SQLite, MySQL or MariaDB and
  PostgreSQL.
- **Interface:** a new interface on shadcn/ui with a top bar, sidebar, command palette and dark mode; tooltips on
  icon buttons and cut text; compact lists on phones; paged lists; a guard for unsaved changes; 13 languages.
- **Installation:** an Unraid template, and every secret variable can be read from a file with `<NAME>_FILE` for
  Docker and Compose secrets.
- **Images:** images for amd64 (x86-64-v2) and arm64 on GHCR and Docker Hub, with an SBOM, provenance and keyless
  cosign signatures.
- **API:** API tokens for scripts, sent as `Authorization: Bearer`, with their own permissions that never exceed their
  owner's; they work with OIDC-only sign-in and MFA, are stored as a hash and never in backups.
- **API:** API tokens in the Account window (a compact new token form with expiry and permissions capped at your own,
  the token shown once with its header and the Claude Code command to copy, revoke) and every token in Settings, API
  access, with the API reference, the authentication header and the MCP client setup.
- **Account:** one Account window for your profile, password, MFA and API tokens, opened from the one Account entry of the
  user menu; edits stay when switching parts and closing asks before discarding them. Administrators edit another user
  in the same window, with Profile and a Sign-in part.
- **MCP:** an MCP server at `/api/mcp` for AI assistants, using API tokens: 28 tools for hosts, access
  lists, certificates, monitoring and the audit log, limited to the token's permissions; delete tools only with the
  token's Allow delete switch.
- **API:** the API reference at `/api-reference` (also from `/api/docs`) describes every route and field with examples,
  in three columns: the routes with a search, what each route does and needs, and its curl, Node and Python code with
  Try it as you or as a pasted token; it starts with a Getting started guide and follows the app's light or dark theme.
- **nginx:** the DNS resolver nginx uses for upstream names is a setting (Settings, nginx, DNS resolver, or `NGINX_RESOLVER`, `NGINX_RESOLVER_HOSTS`, `NGINX_RESOLVER_IPV6`, `NGINX_RESOLVER_VALID`).
- **Proxy hosts:** several servers per proxy host and custom location, in the form and through the API (`npmpro_servers`), with round robin, least connections, IP hash, hash or random two, per server weight, max fails, fail timeout, backup and down (shown as badges in the form), passive health only, and "+N" in the destination column.
- **Hosts:** a name under a wildcard can use the wildcard or get its own record (Convert to own record, Convert to wildcard), and an existing record can be taken over in the same save.
- **Hosts:** saving a new host, or a host whose names or DNS records changed (a name ticked, unticked or converted), checks its DNS in the background.
- **Monitoring:** a live log stream of the nginx access, error, stream and TLS logs for administrators (Server-Sent Events), filtered and redacted on the server, with a Live log history setting (`LIVE_LOG_HISTORY`).
- **Monitoring:** a Live log tab on the Monitoring page: follow the access, error, stream and TLS logs with filters for host, status and text, a detail row per line, Pause and a 2000 line view, and the backend log.
- **Settings:** a card says when an environment variable hides a saved value, and the start-up log names them.
- **Database:** an older develop image database is converted at the first start (sessions end once, buffering modes map to on or off, dates back to the container time zone).
- **Hosts:** retry the config of a failed host, one or all: Retry config in the row menu, Retry in the status tooltip, and Retry all on the dashboard config errors tile and in a list filtered by Config error.

### Changed

- **Certificates:** the renewal run reloads nginx only when a certificate in use or an OCSP response changed (before, every run did, and a reload ended long connections such as websockets after `NGINX_WORKER_SHUTDOWN_TIMEOUT`); a failed reload is retried at the next run.
- **Logs:** the container log is limited to three files of 10 MB in `compose.yaml` and the Unraid template.
- **CrowdSec:** the bouncer reports itself as `crowdsec-npmpro-bouncer`; its API key and the bans stay.
- **Logs:** new installs write the access and stream logs as JSON, the format the NPMpro CrowdSec collection reads best. Existing installs, imports and database moves keep their format, a full restore brings the format of the backup (classic when it has none); `NGINX_LOG_FORMAT` still wins.
- **CrowdSec:** the bouncer settings file is `/data/npmpro/crowdsec.conf`, written by NPMpro only (the old generated file in `/data/crowdsec` is removed at the first start, a hand-edited one is imported and renamed); the admin UI choice defaults to Bans only on new installs and on installs moved from an old `crowdsec.conf`, installs that already had CrowdSec settings keep theirs.
- **Sign-in:** without `COOKIE_SECRET` the secret that signs the session cookie is made once and kept in `/data/npmpro/cookie-secret`, so a restart, recreate or upgrade no longer signs everyone out.
- **Certificates:** the DNS propagation time is 0 to 3600 seconds, and certificate requests wait up to two hours for certbot.
- **Hosts:** the host window tabs follow the setup order (Details, TLS, Locations, Pages, DNS, Advanced); the Rate limit and Connection limit cards start closed with a summary and their switch in the title, with the rarely changed options under More options.
- **Forms:** a click on a blocked Save, or a refused save, checks the whole form in every window, marks every field to fix (also ones not visited yet) and goes to the first error on the earliest tab with one; messages the window set itself stay.
- **Database:** a database move needs PostgreSQL 15 or newer (13 and 14 are out of upstream support); CI tests PostgreSQL 19.
- The instance key file is now /data/npmpro/secret.key (renamed at the first start).
- **API tokens:** cannot redirect CrowdSec, GeoIP, the ACME server or resolvers, nor create or export a backup with secrets or set a schedule passphrase (nor restore or merge the CrowdSec and Monitoring parts of a backup), and read no personal values or account ids.
- **Environment page:** shows the first-start admin email and lists COOKIE_SECRET, the MySQL TLS variables and NPMPRO_SECRET_KEY_FILE.
- **Database:** the page and API show whether a database user is set, not its name.
- **Docs:** how NPMpro classifies environment values and settings (secret, personal, plain), and that a backup without secrets holds personal data.
- **CrowdSec:** the NPMpro CrowdSec items no longer include the stream flood scenario (running `scripts/crowdsec-npmpro.sh` again removes it), and the log parser only reads lines from their start, so a forged Referer cannot be parsed as a log line.
- **Access lists:** a host with several access lists ends with deny all unless every list on the host ends with allow all.
- **Access lists:** an access list whose only rule is deny all now refuses every visitor; it left the host open before.
- **GeoIP:** installs without MaxMind credentials switch to DB-IP Lite; the active provider is credited under the traffic map and in Settings, GeoIP; the footer credits both providers.
- **Notifications:** mails have the NPMpro look (logo, light and dark mode).
- **Hosts:** saving is safer: a save whose nginx reload fails is kept and says so, streams cannot use NPMpro's own
  ports or ranges wider than 1000 ports, and Pass Auth to Upstream with several access lists needs every list to allow
  it.
- **nginx:** NPMpro's built-in locations take priority over regex locations, and workers are pinned to CPUs only when
  the Pin workers to CPUs setting is on.
- **Data:** the app data lives in `/data/npmpro`; an older data folder is moved there once at the first start, and
  the old folder is kept as a backup.
- **Certificates:** Baidu moves to Baidu AI Cloud DNS, so it needs Baidu AI Cloud keys; the old Beget plugin stays for
  the certificates that already use it.
- **Landing pages:** the visit time on the built-in pages can show the visitor's local time, or local time with UTC
  (Settings, Landing pages, Page details); UTC stays the default.
- **Certificates:** the container starts without a reachable ACME server: the account registers at the first
  certificate request, renewals keep the CA that issued each certificate, and the profile and OCSP Must-Staple apply
  per CA.
- **DNS credentials:** Test and Load domains in the credential window, also for a new credential (nothing is stored before Save); Add domains on the Domains tab opens the chosen credential's window.
- **Hosts:** the DNS state and the Create record choice of each name are on their own DNS tab, with a one-line summary on Details.
- **Hosts:** a host's DNS check result is kept when a save keeps its names and DNS records; the DNS tab shows addresses under the state.
- **Database:** a database with migrations this version does not know stops the start with a message naming them, before any change.
- **Hosts:** a host and its locations can no longer set two different upstreams for one forward authentication provider.
- **Hosts:** a domain name another host already uses is also refused when the names differ only in case on MySQL and MariaDB, only by non-ASCII letter case, or when the other host has it as a regular expression server name.
- **Streams:** a second enabled stream on the same incoming port (or an overlapping range) and protocol is refused, and the forwarding port must be empty, `$server_port` or 1 to 65535; stored streams stay until changed.
- **Certificates:** the reachability test of a certificate needs the manage permission for certificates.
- **CrowdSec:** the API field `admin_ui_excluded` is replaced by `admin_ui` (`checked`, `bans` or `out`).
- **CrowdSec:** with the LAPI unreachable, live mode lets requests through and remembers that for Cache answers for.
- **CrowdSec:** with AppSec on, the AppSec sees the client's HTTP version.
- **CrowdSec:** a saved key that cannot be decrypted is named in the start log, and the admin UI warning no longer shows while the bouncer is off.
- **DNS credentials:** a move from the old image creates one credential per key, not one per spelling.
- **Settings:** `TZ` is optional: without it the Time zone setting (Settings, Advanced) is used, and UTC when it was never saved.
- **Logs:** with Write log files on, `error.log` on disk is written at level `warn` like the docker logs.
- **Monitoring:** the first start fills an all-hosts total of the stored traffic statistics once; the stored statistics take about twice the space.
- **Users:** a user without a real picture gets initials on a colour drawn by NPMpro, also with Gravatar on; stored pictures change at the next refresh.
- **Image:** bash tab completion and Python's `ensurepip` are no longer in the image.
- **nginx:** nginx is built without debug support, so a `debug_connection` line in `custom_nginx/events.conf` is ignored with a warning.
- **Nextcloud AIO:** a new AIO proxy host uses response buffering RAM only (forced) instead of buffering off; existing AIO hosts keep their mode.
- **API:** npmpro_proxy_response_buffering of proxy hosts and locations is one of six modes instead of true or false; a boolean is refused.
- **Access lists:** on plain HTTP, a Force HTTPS host whose every location uses the same country list refuses a blocked visitor (403 page or 444) instead of redirecting to HTTPS; certificate challenges still pass.
- **DNS:** Oracle Cloud uses the plugin `certbot-dns-oraclecloud`; saved credentials stay valid and certificates move at their next renewal.
- **DNS:** DreamHost has a new entry for its new API (a new key is needed), and GoDaddy one for personal access tokens; the GoDaddy plugin with key and secret is kept as GoDaddy (old plugin) for what already uses it.
- **Users:** Add User shows a note when invitations are not offered: the user cannot sign in until a password is set, with Set Password in the row menu; hidden while OIDC sign-in is on or password sign-in is off.
- **Monitoring:** the selected time range and the status filters are filled with the brand colour.
- **Interface:** help windows and the API guide scroll with the keyboard.
- **Interface:** grey secondary text meets the contrast minimum in the light theme.
- **Interface:** every page has its own browser tab title, such as "Proxy Hosts | NPMpro".
- **Sign-in:** after a session ends, the sign-in page says "Your session ended. Sign in again."

### Removed

- The optional caddy container that redirected port 80 to HTTPS (the `caddy` folder and its commented service in
  `compose.yaml`); Redirect all HTTP to HTTPS replaces it.
- **DNS:** the providers CloudXNS and Google Domains (both services are closed) and the plugin for DreamHost's old API, which DreamHost shut down. The failed renewal of a certificate that uses one says what to do.

### Fixed

- **Database:** MySQL 8 without TLS is named in the startup log (set `DB_MYSQL_SSL=true`); a full disk answers 507 "The data folder is full" and a busy database 503 instead of Internal Error.
- **DNS:** challenge plugins are installed after a backup restore or merge and before a renewal, so no restart is needed; a failed install is logged.
- **Database:** empty leftover `knex_migrations` tables of older installs no longer stop the database move.
- **Start:** a first start on a data folder owned by another user takes it over, and when it cannot (closed folder, private keys) stops with a message naming the fix (`PUID`/`PGID` with `FOWNER` and `DAC_OVERRIDE`, or `chown` on the host).
- **Start:** two first starts on one database no longer block each other, and a new install no longer prints an mv error for missing old logs.
- **Users:** `password-reset.js` changes the database NPMpro uses (SQLite, MySQL, PostgreSQL, also after a move), names the engine, and refuses a missing SQLite file with one line.
- **nginx:** nginx starts again by itself after its master process died (the orphaned workers are ended first), and the health check fails while no nginx master runs.
- **nginx:** temp files are cleared on a container restart (no more rm errors for nginx's temp files in the log), and the open file limit of nginx is set to twice `NGINX_WORKER_CONNECTIONS` (up to the container's hard limit), so a high connection count no longer warns or runs out of files.
- **Hosts:** an `Upgrade: h2c` request (in any case, also inside a list) is no longer passed to the upstream; websockets pass as before.
- **Access lists:** a list user without a password (after a restore or merge without secrets) no longer leaves the host open: that user cannot sign in until a password is set, and the restore and merge results name such lists.
- **Access lists:** passwords stored in clear text (data moved from nginx-proxy-manager) are hashed at the first start after the update, which also writes every access list file again, so those users can sign in.
- **Users:** saving permissions that hide every section no longer locks user management for everyone.
- **Hosts:** the hosts report counts only the host types the user may view.
- **Start:** a container whose HTTP or HTTPS port was busy during the first nginx reload starts on its own once the port is free, and the log says that the port is in use (with the process, when it runs in the container).
- **CrowdSec:** an API key the LAPI refuses no longer makes AppSec block every request when the failure action is deny (an AppSec 401 the LAPI does not confirm still follows the failure action); Settings and the dashboard report the refused key.
- **Start log:** an ACME email saved in Settings, Certificates & TLS is shown as set (with its source) instead of "not set".
- **Version check:** no error in the log while no release is published (GitHub answers 404).
- **Certificates:** Certbot no longer renews certificates that were deleted in NPMpro (on an install with at least one
  certificate left).
- **Landing pages:** on an install running as root (no `PUID`), every start closed the landing page, ACME challenge,
  avatar and access list folders to nginx's workers (mode 750 without the workers' group), so a 404 host showed
  nginx's own error page instead of the landing page. The folders are repaired at the next start.
- **Database:** data of nginx-proxy-manager 2.17.0 and newer starts NPMpro; it stopped at start with "migration directory is corrupt".
- **Forward authentication:** tinyauth and authentik pass their user and Authorization headers to gRPC upstreams, and a client can no longer send those headers itself to a gRPC upstream behind them.
- **Certificates:** a host with Force HTTPS answers the HTTP challenge on plain http, so a host with required mTLS renews its Let's Encrypt certificate again.
- **Forward authentication:** oauth2-proxy, VoidAuth and Authelia pass their user headers to gRPC upstreams.
- **Forward authentication:** an empty upstream no longer breaks the nginx config; a save or enable without an upstream is refused.
- **OIDC:** a sign-in that starts on another address than the redirect domain is sent to the redirect domain first, so the sign-in cookies are set where the provider returns; a callback without a started sign-in is refused and its log line names the redirect domain.
- **CrowdSec:** NPMpro's requests to CrowdSec name NPMpro and its version in the User-Agent, so CrowdSec no longer logs `bad user agent 'node'` every minute.
- **Access lists:** users keep the order in which they are saved; a changed password no longer moves a user to the end of the list and of its password file.
- **DNS:** Constellix, Core Networks and DNSPod install again and are offered for new certificates and credentials.
- **DNS:** a FreeDNS, Hover, Selectel api v2 or Isset certificate no longer stops certbot for every certificate of the instance. After each plugin install NPMpro checks that certbot still starts and removes a plugin that stops it.
- **DNS:** a credential whose provider is no longer offered opens with its provider shown instead of an empty field.
- **Interface:** a part of the page that fails to load after an update reloads the page once; if it fails again, the page shows a Reload button instead of going blank.
- **Interface:** error texts no longer show raw placeholders, and a lost connection shows "Cannot reach NPMpro. Check the connection and try again."
- **Hosts:** the host lists show a changed certificate at once after a certificate change.

### Security

- **Project:** a security policy (`SECURITY.md`): vulnerabilities are reported privately through GitHub; issue forms for bugs and features, questions go to Discussions.
- **Images:** the documented signature check and the release check accept only images signed by the project's build workflow from `develop` or a release tag; a release fails when its GHCR image has no valid signature.
- **API tokens:** the four POST routes that delete (DNS credential merge, DNS credential challenges delete, Dynamic DNS record remove-at-provider and leave) need Allow delete, and testing or moving the database needs a signed-in session.
- **Setup:** the first administrator can be created from the setup page only from a local or private address; on a server reached over the internet use `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` or an SSH tunnel. A refused setup is logged with its address, and an address refused five times waits five minutes.
- **Users:** a user who manages certificates can make NPMpro call https addresses on the local network through a self-hosted DNS provider endpoint; the permission help says so.
- **Hosts:** only administrators can set or change the custom nginx config of a host (Advanced tab, the `location /` block, custom locations and streams); other users see a stored value read-only.
- Secret variable values are hidden in the backend log, and log lines no longer hold email addresses.
- **Container:** the Compose file and the Unraid template drop every capability NPMpro does not need, nginx workers
  run as their own user, `PUID` binds ports below 1024 without a host setting, and certbot and every DNS plugin are
  pinned and checked against the image's certbot.
- **Sign-in:** a constant-time login check, a rate limit on sign-in, and stricter validation of upstreams, forward
  authentication and domain names; users who are not administrators cannot set unix socket targets or regex domains.
- **Requests:** a client cannot pass its own `X-Npmpro-Request-Id` to an upstream, and `X-Forwarded-Proto` is taken
  only from trusted proxies.
- **Access lists:** the API no longer returns the basic-auth users' password hashes.
- **Requests:** forwarding, client address and forward authentication identity headers sent by a client no longer reach upstreams, PHP or providers; `X-Forwarded-For`, `X-Real-IP`, `X-Forwarded-Proto` and `X-Forwarded-Host` always carry NPMpro's values (`CLEAR_CLIENT_HEADERS=false` lets the removed ones through); the CrowdSec AppSec still inspects the headers as the client sent them.
