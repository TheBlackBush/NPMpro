# Security

How NPMpro is hardened and the security options you can add. CrowdSec (with AppSec, bot detection and rate limit bans) has its own page: [CrowdSec](CrowdSec).

## Hardening in NPMpro

- hardened TLS by default: patched nginx built with aws-lc compiled from source, enforced cipher and curve order, certificate compression (zlib-ng and brotli), optional encrypted client hello (see [Encrypted Client Hello (ECH)](Security#encrypted-client-hello-ech))
- security headers always sent, fingerprinting headers stripped, based on the OWASP secure headers project
- forwarding and identity headers from clients are rewritten or removed before they reach an upstream, see [Headers from clients](Security#headers-from-clients)
- several access lists per host and per location, see [Usage](Usage#access-lists)
- a hardened web UI: https, strict CSP, an httpOnly cookie instead of local storage, rate limits and more
- opt-in logging: no log files on disk unless you turn them on
- rate limiting per host: requests per client IP for proxy, redirection and 404 hosts, see [Rate limiting per host](Host-options#rate-limiting)
- CrowdSec support, including AppSec (WAF) and bot detection: [CrowdSec](CrowdSec)
- forward authentication in front of your services: [Forward authentication](Forward-Authentication)
- API tokens for scripts: stored only as a SHA-256 hash, each permission capped at the owner's, failed attempts rate limited, see [API tokens and MCP](API-tokens-and-MCP)
- the API reference at `/api-reference` is a page of the web interface with its CSP (only NPMpro's own scripts, styles
  and fonts); a token pasted there for Try it stays in the page's memory and is never stored, see
  [API reference](API-tokens-and-MCP#api-reference)
- HTTP/3: expose the https port over udp too (443/udp)
- HSTS: add your domain to the [HSTS preload list](https://hstspreload.org) if you enabled HSTS for it
- users who are not administrators cannot set raw nginx config, a request variable ($) or a unix socket (unix:) as a forward target, serve files from outside /var/www, or use a regular expression (a name starting with ~) as a domain name; values an administrator stored stay and can be kept
- a sign-in for an unknown or passwordless account takes as long as a wrong password, so the answer time does not tell which email addresses exist

## Headers from clients

NPMpro decides which forwarding and identity headers an upstream (proxy, gRPC, PHP) and a forward authentication provider get: a client cannot hand them its own.

- **Rewritten on every request:** `X-Forwarded-For` and `X-Real-IP` (the client address, after Trusted proxy IPs and PROXY protocol), `X-Forwarded-Proto` (`http` or `https`; from a trusted proxy its own value, see [Configuration](Configuration)) and `X-Forwarded-Host` (the host name, with the port when it is not the default). PHP and custom nginx configs that read these headers see the same values. Always on. A `set_real_ip_from` of your own inside a location of a custom config then reads NPMpro's `X-Forwarded-For`, not the proxy's: put trusted proxies in Trusted proxy IPs (Settings, Network) instead.
- **Removed:** the client's copies of
  - the other forwarding headers: `Forwarded`, `X-Forwarded`, `Forwarded-For`, `X-Forwarded-Port`, `X-Forwarded-Prefix`, `X-Forwarded-Server`, `X-Forwarded-Ssl`, `X-Forwarded-Scheme`, `X-Forwarded-Protocol`, `X-Forwarded-Uri`, `X-Forwarded-Path`, `X-Forwarded-Method`;
  - headers with the same meaning: `Proxy`, `X-Original-*`, `X-Rewrite-URL`, `CloudFront-Forwarded-Proto`, `Scheme`, `Https-From-Lb`, `Front-End-Https`;
  - Cloudflare's address headers `CF-Connecting-IP`, `CF-Connecting-IPv6` and `CF-Pseudo-IPv4`;
  - client address headers that common libraries read: `X-Client-IP`, `Client-IP`, `X-Cluster-Client-IP`, `True-Client-IP`, `Fastly-Client-IP`, `Fly-Client-IP`, `X-Appengine-User-IP`, `X-Azure-ClientIP`, `DO-Connecting-IP`, `X-Envoy-External-Address`, `X-ProxyUser-IP`, `X-Appengine-Remote-Addr`, `CloudFront-Viewer-Address`, `X-Vercel-Forwarded-For`, `X-Fah-Client-IP`, `X-Nf-Client-Connection-Ip`, `X-Sucuri-ClientIP`, `Incap-Client-IP`;
  - forward authentication identity headers: `Remote-*`, `X-Auth-Request-*`, `X-Anubis-*`, `GAP-Auth`, `X-User`, `X-Email`, `X-Groups`, `X-Username`, `X-Preferred-Username`, `X-Access-Token`, `X-User-Email`, `X-Department`, `X-Organization`, and authentik's `X-authentik-username`, `X-authentik-groups`, `X-authentik-entitlements`, `X-authentik-email`, `X-authentik-name`, `X-authentik-uid`, `X-authentik-jwt`, `X-authentik-meta-*` and `X-App-User`.

  A name with `*` covers every header that starts with it.
- **Passed:** every other header, among them `X-authentik-CSRF` (the authentik interface needs it), `CF-IPCountry`, `CF-Ray`, `CF-Visitor`, `Authorization` and cookies.
- With forward authentication, the provider's own headers still reach the upstream: NPMpro sets them after it removed the client's.
- `CLEAR_CLIENT_HEADERS=false` (read at start, recreate the container after a change) lets the removed headers through again, for a setup that sends them through NPMpro on purpose, for example an auth proxy in front of NPMpro that passes `Remote-User`. The four rewritten headers stay rewritten.

## Bot detection and rate limiting

Bot detection is described on the CrowdSec page: [Bot detection](CrowdSec-Protection#bot-detection-optional). A host can also limit requests per client IP itself, see [Rate limiting per host](Host-options#rate-limiting); CrowdSec can ban clients that keep hitting a limit: [Rate limiting](CrowdSec-Protection#rate-limiting).

Behind another proxy, load balancer or tunnel, set Trusted proxy IPs (Settings, Network) before you turn a rate limit on. Without it every visitor has the proxy's address and one limit hits all of them. The same holds for country rules, see [Private and local addresses](#private-and-local-addresses).

## Verify an image

Every published image (`ghcr.io/theblackbush/npmpro` and `blackbush/npmpro`, every tag) is signed by the GitHub
workflow that built it, without a key (Sigstore). To check one:

    cosign verify ghcr.io/theblackbush/npmpro:latest \
      --certificate-identity-regexp '^https://github.com/TheBlackBush/NPMpro/' \
      --certificate-oidc-issuer https://token.actions.githubusercontent.com

## SBOM

Every image carries a list of its packages (SPDX) and its build provenance. To see them:

    docker buildx imagetools inspect ghcr.io/theblackbush/npmpro:latest --format '{{ json .SBOM }}'

Scanners such as Trivy, Grype or Docker Scout read it from the registry.

## Encrypted Client Hello (ECH)

- NPMpro supports generating and automatically rotating Encrypted Client Hello (ECH) keys. To enable and configure ECH, you need to set up a cron script that triggers the key generation and updates your DNS records.
- When the container starts, it automatically creates an empty file at `/opt/npmpro/tls/ech/cron.sh`. You need to fill this file with a script to handle your ECH keys.
- If this file is not empty, NPMpro will automatically execute it regularly, enable ECH in the nginx configuration, and reload nginx after execution.
- Inside your `cron.sh`, use the built-in `ech.sh` command to generate your keys. The syntax is: `ech.sh <public-name> <identifier> [max-name-length (default 64)]`.
- This command generates the keys in `/opt/npmpro/tls/ech/` (saving the current and previous keys) and outputs the Base64-encoded ECH config list to standard output, which you can capture to update your DNS records.
- Because ECH requires advertising your public key via an HTTPS DNS record, your `cron.sh` must push the newly generated config to your DNS provider. 
- There is an example cron.sh script for Cloudflare in the repository: [`ech-cron-cloudflare-example.sh`](https://github.com/TheBlackBush/NPMpro/blob/develop/ech-cron-cloudflare-example.sh). You can adapt this script, add your API tokens, define your zones/records, and place its contents into `/opt/npmpro/tls/ech/cron.sh`.
- By default, the container will run your `cron.sh` script and reload nginx on container start and then every hour after container start. You can change this interval with ECH key rotation interval in Settings, Certificates & TLS (or `ECH_ROTATION_INTERVAL`).
- It is recommended to use your servers hostname/PTR record as public name, make sure a (dead) host with a valid cert for your public name exists. The "identifier" is only used as part of the filename.
- It is recommended to only use one ECH key shared for all your hosts. If you configure multiple ECH keys then only the one with the alphabetically first "identifier" will be used in the retry_configs response.
- Do not set HTTPS records for FQDNs which use a CNAME record, but set them for the CNAME target, as only the HTTPS record of the CNAME target will be used by chromium.
- Deleting/clearing the cron.sh will disable ECH, but you still need to remove ECH from the HTTPS records yourself

## Geoblocking

Access lists can allow or block visitors by country. NPMpro looks the country up in its GeoIP database (Settings, GeoIP, see [Monitoring](Monitoring)), and nginx checks it before the request reaches your upstream. Visitor IPs are never sent anywhere.

### Country rules in access lists

Set the rules on the Countries tab of the access list window. Choose a mode:

- **Off:** no country rules (the default).
- **Allow only these countries:** every other country is blocked.
- **Block these countries:** every other country passes.

Add countries with **Add a country**. The picker searches by the country's name in the interface language or by its two-letter code, so with the interface in German both "Deutschland" and "DE" find Germany. Every country can have a comment. Private and local addresses always pass (see below). A list with country rules applies to every proxy host and custom location that uses it.

The access list table shows a badge for each list with country rules: **Allow N countries** or **Block N countries**.

Two switches sit under the picker:

- **Block visitors whose country is unknown** (see [Unknown countries](#unknown-countries)).
- **Close the connection without an answer (444)**, see below.

How a request is checked:

- Countries are checked first, then the IP and password rules of the list. Satisfy any covers the IP rules and the passwords only: a visitor from a blocked country is refused even if an IP rule would allow the address or the password is right.
- A proxy host or location can use several access lists. The first list that blocks the visitor decides the answer.
- A blocked country gets 403 with the denied page, or the connection is closed without an answer (444) when the list has "Close the connection without an answer (444)" on. 444 is only for country blocks: IP and password refusals keep the denied page.
- The refusal is answered by NPMpro itself, so forward authentication (Tinyauth, Authelia, VoidAuth) and Anubis never see it. An `error_page 403` in the advanced config of a location does not apply to country refusals; one at server level does.
- Certificate challenges (`/.well-known/acme-challenge/`) are never blocked, also in a custom location of that path with the type empty, `^~` or `=`. A regex location (`~`, `~*`) keeps the country rules, as it can match other paths too.

### Private and local addresses

These ranges always pass country rules: `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10` (CGNAT), `::1/128`, `fc00::/7` and `fe80::/10`. Behind a proxy that NPMpro does not trust (no `set_real_ip_from`), every visitor looks like the proxy's private address and passes. Set the trusted proxies first.

### Unknown countries

Some public addresses have no country in the database. Each list decides: the switch "Block visitors whose country is unknown" is on by default in allow mode and off in block mode (the API value `auto`). Turn it the other way to change that.

### Without a database

Without a usable GeoIP country database, country rules let every visitor pass (fail open), so a missing database never locks you out. Saved countries stay. While the database is missing:

- you can still rename the list, remove countries, change the 444 setting and turn the country rules off, but you cannot turn a mode on, change it or add a country;
- the access list window shows a warning, the access list page shows a banner above the table, and Settings, GeoIP shows an alert for the lists with country rules;
- the `geoip.failed` notification fires with the reason `missing`, see [Notifications](Notifications).

The same happens when the database is there but nginx refuses NPMpro's `geoip_country` line (for example a duplicate it did not see, below): NPMpro falls back to letting every country pass so nginx keeps working, logs the nginx error, shows the warnings and sends `geoip.failed` with the reason `nginx`. Saving and changing country rules still works then, as the database itself is usable.

A list with only country rules cannot be switched off or emptied of countries: an access list needs at least one rule or user. Delete the list, or add an IP rule first.

### Your own geoip_country

If `/data/custom_nginx/http_top.conf` or `/data/custom_nginx/http.conf` has its own `geoip_country` line, it wins: NPMpro's rules use the database that line names, and NPMpro does not write its own. Remove the line to use the database of NPMpro's provider. NPMpro notices an added or removed line when you save an access list or a proxy host, at a restart, and otherwise within an hour. Saving a stream, redirection or 404 host notices an added line too, so that save does not fail on a duplicate `geoip_country`.

- NPMpro only sees a `geoip_country` that starts a line in those two files. One in an included file, in conf.d or after another statement on the same line is not seen: nginx then refuses the duplicate and NPMpro falls back to letting every country pass (see Without a database) until you fix it.
- If your own line names a database file that is gone, nginx does not start, as before. NPMpro only rescues its own line: when its file is missing, empty, truncated or not a MaxMind database, NPMpro lets every country pass at start.

### API

The access list fields are `npmpro_geo_mode` (`off`, `allow` or `deny`), `npmpro_geo_unknown` (`auto`, `pass` or `block`), `npmpro_geo_drop` (boolean) and `npmpro_countries` (a list of `country` and `npmpro_comment`, returned with `expand=npmpro_countries`). `GET /api/nginx/access-lists/geoip` tells whether a country database is usable (`available`, it decides which country rules can be saved), whether the rules let every visitor pass now (`fails_open`: no database, or nginx refused NPMpro's line), which provider is active, whether a custom `geoip_country` is in use and how many lists have country rules. See the Swagger UI at `/api/docs`.

## Legacy: hand-written geoblocking

Use the country rules above instead. If you followed this example before, move its countries into an access list, then delete the example. While its `geoip_country` line is present it decides which database the built-in country rules use (see above).

An example, supported mainly by the community.

1. get the GeoIP databases: either keep DB-IP Lite (the default, no account), enter your MaxMind credentials under Settings, GeoIP (see [Monitoring](Monitoring)), or deploy the legacy geoipupdate container (see the compose.yaml for an example, create credentials [here](https://www.maxmind.com/en/geolite2/signup)). With DB-IP Lite the country file is `dbip-country-lite.mmdb`, so use that name in the `geoip_country` line below.
2. open and edit this file: `/opt/npmpro/custom_nginx/http_top.conf`, if you changed /opt/npmpro to a different path make sure to change the path to fit, the database is only reread when nginx reloads
```yaml
geoip_country /data/goaccess/geoip/GeoLite2-Country.mmdb;

# whitelist example, you can add as many country codes as you want, country code list: https://en.wikipedia.org/wiki/ISO_3166-1_alpha-2#XY
#map $geoip_country_code $geoip2_country_rule {
#  default no;
#  AA yes;
#  XY yes;
#  '' yes; # if you want to allow IPs with unknown country codes, if you don't do this make sure to allow private IPs
#}

# blacklist example, you can add as many country codes as you want, country code list: https://en.wikipedia.org/wiki/ISO_3166-1_alpha-2#XY
#map $geoip_country_code $geoip2_country_rule {
#  default yes;
#  AA no;
#  XY no;
#  '' no; # if you want to block IPs with unknown country codes, if you do this make sure to allow private IPs
#}

# uncomment if you block/don't allow IPs with unknown country codes
#geo $is_private_ip {
#  default no;
#  127.0.0.0/8 yes;
#  10.0.0.0/8 yes;
#  172.16.0.0/12 yes;
#  192.168.0.0/16 yes;
#  169.254.0.0/16 yes;
#  ::1/128 yes;
#  fc00::/7 yes;
#  fec0::/10 yes;
#}
```  
3a. to set it per location: press the gear button (on the tab itself, not the tab selection) on the details tab (or on the custom location you want to use), set your proxy settings and paste the following in the new text field at the bottom, you may want to adjust the last lines (do not use the advanced tab with this example as it may break cert renewals):
```yaml
# uncomment if you block/don't allow IPs with unknown country codes
#if ($is_private_ip = yes) { 
#  set $geoip2_country_rule yes; 
#} 
if ($geoip2_country_rule = no) { 
  return 444; # this rejects the connection, but you can also return 403 to tell the client that it was denied
} 
```
3b. to set it for an entire host: put this in the advanced tab:
```yaml
# uncomment if you block/don't allow IPs with unknown country codes
#if ($is_private_ip = yes) { 
#  set $geoip2_country_rule yes; 
#}
if ($request_uri ~* "^/\.well-known/acme-challenge/") {
    set $geoip2_country_rule yes;
}
if ($geoip2_country_rule = no) { 
  return 444; # this rejects the connection, but you can also return 403 to tell the client that it was denied
} 
```
3c. to set it for all http hosts of them same type: put this in the `custom_nginx/server_proxy.conf` / `custom_nginx/server_redirect.conf` / `custom_nginx/server_dead.conf` file(s):
```yaml
# uncomment if you block/don't allow IPs with unknown country codes
#if ($is_private_ip = yes) { 
#  set $geoip2_country_rule yes; 
#}
if ($request_uri ~* "^/\.well-known/acme-challenge/") {
    set $geoip2_country_rule yes;
}
if ($geoip2_country_rule = no) { 
  return 444; # this rejects the connection, but you can also return 403 to tell the client that it was denied
} 
```
3d. to set it for all http hosts: put this in the `custom_nginx/server_http.conf` file:
```yaml
# uncomment if you block/don't allow IPs with unknown country codes
#if ($is_private_ip = yes) { 
#  set $geoip2_country_rule yes; 
#}
if ($request_uri ~* "^/\.well-known/acme-challenge/") {
    set $geoip2_country_rule yes;
}
if ($geoip2_country_rule = no) { 
  return 444; # this rejects the connection, but you can also return 403 to tell the client that it was denied
} 
```
4. you can create multiple rule lists by adding multiple map directive, but you need to use a unique name instead of `$geoip2_country_rule` for each rule list (you need the unique name also in the custom locations)

## ACME servers

An ACME directory URL entered in Settings must be `https://` and may not point at this host, link-local addresses (cloud metadata), multicast or reserved ranges; private LAN addresses are allowed, so a CA such as step-ca on your network works. The backend checks it on every read it makes of that directory (a Connect, the profile list, a registration), and the start does not read it: the start's profile check reads only an `ACME_SERVER` variable or the default CA. An `ACME_SERVER` variable is trusted as it is. Certbot's own connections to the CA are not checked; only administrators can choose a CA. Replace account (a button next to Change on the ACME account card) can deactivate the old account at the CA; after that it can no longer revoke, and NPMpro revokes with each certificate's own key. Replace account needs a signed-in administrator (API tokens are refused). Administrators add other CAs under Other CAs; anyone who may manage certificates chooses among the CAs set up, and the API refuses a certificate request or a re-issue at any other CA, for administrators too.

## DNS provider APIs

Calls to DNS provider APIs (zone lists and dynamic DNS) go through the outbound check: no request reaches this host, link-local or reserved addresses, and no redirect is followed. They must be `https://`; the one exception is a PowerDNS API on a private LAN address, which may use `http://` (the address is checked again when the connection opens, so a name cannot switch to another address in between). Error messages from providers are cut and every secret of the credential is replaced by `***`.

The dynamic DNS updater's address services (`DDNS_IPV4_SERVICES`, `DDNS_IPV6_SERVICES`) must be `https://` and go through the same outbound check, so they cannot reach this host, link-local addresses (cloud metadata), multicast or reserved ranges. Private LAN addresses are allowed, as for the other admin-set URLs; a service on your network can tell an address, but only a public unicast address it answers is ever used. An answer counts only when it is one public address, and a new address is written only when a second service confirms it: one service alone, or two that disagree, change nothing. Provider tokens never appear in the status, the history or the log.

The Custom HTTP dynamic DNS provider calls a URL an administrator sets, so only administrators can add, see or change such a record. The URL (often with a token in it) is stored encrypted and never shown again, written to the log, the history, an error or the audit log, or put in a backup without secrets. It must be `https://`, placeholders are allowed only in the path and the query, and it goes through the same outbound check as the other provider calls, at save and at every call. The account details of the Namecheap, No-IP and Dynu presets are stored encrypted in the same way; the user name and the password are never shown again (the Namecheap domain is shown).

A credential's endpoint is not an admin-only setting: any user who may manage certificates can set it, so a PowerDNS endpoint can point at a LAN address over `http://`. Load domains in the credential window then sends one GET request there, also with the values of a credential not saved yet. The limits stay the same: the outbound check, no redirect, and from an answer other than 200 only a short message with the secrets removed. This is no more than certbot itself can already reach with such a credential, since its PowerDNS challenge contacts the same endpoint.

The DNS checks only read. The credential Test, the host check and the CAA check ask a provider for a zone page or a record, look up names in DNS and read the CA's ACME directory; they write nothing and store only states, addresses and scrubbed messages (in memory for the host check and the CAA check). The provider calls go through the outbound check and the secrets of the credential are removed from every message, as above. The challenge cleanup is the one place that deletes at a provider: only TXT records at `_acme-challenge` names that you ticked and confirmed, each read again just before its delete (a record that changed is skipped), never while a certificate request or renewal runs, and with the certificate locks held. The audit log gets the names and the count, not the values. CNAME delegations are never touched. These actions need the Certificates manage permission (the credential Test, the host check's provider read and the cleanup) and use the saved credential, so its secrets are never shown again.

The host record option (see [DNS records for a host](DNS-Host-records#dns-records-for-a-host)) is off by default and writes at a provider only for a name you ticked, with a credential you can see and the Certificates manage permission. It never overwrites a record it did not create: a name that holds another value is only changed after you press **Adopt and update**. It deletes only what NPMpro created, and only the exact address it wrote; a record that holds another value by then stays. Its reach test sends one request to the public address this instance found (never to a typed or resolved address) with the host name as Host header, for a one-time file in the challenge folder that is removed afterwards, and only a public address is used. A save never waits for the provider, and the provider calls go through the outbound check as above.

## Outbound mail

The mail server is an outbound connection, so it goes through the same check as the other admin-set addresses: no loopback, link-local, multicast or reserved address, and private LAN addresses are allowed. The connection goes to the address that was checked, and every address of the name must pass. A login (user and password) is never sent in plain text to an address outside your private LAN: with **Security** set to **None**, NPMpro refuses it. See [Notifications](Notifications#how-the-mail-server-is-reached).

The mail password is encrypted in the database. It is never returned by the API or shown in the UI (the form shows only that one is set), and it goes into a backup only with secrets, where the whole file is encrypted. Saving the mail server settings needs a signed-in session, so an API token cannot change where mail goes.

**Session only settings.** An [API token](API-tokens-and-MCP) cannot save the CrowdSec settings, run the CrowdSec connection test, save the GeoIP settings, change the ACME server, the Dynamic DNS IP services and resolver or the nginx resolver addresses, create or export a backup with secrets, or restore or merge the CrowdSec and Monitoring parts of a backup. The CrowdSec settings (the LAPI and AppSec URLs receive the stored key, and the connection test sends the key to a URL in the request) and the GeoIP settings (the account id and the stored license key travel together) send a stored secret. The ACME server receives the account and every new certificate request, and the Dynamic DNS IP services and resolver and the nginx resolver addresses decide where lookups go, so a token that could change them would redirect those. These marks cover the settings fields: raw nginx config (the advanced config of a host, the custom nginx files) stays open to an Administrator token, see [API tokens and MCP](API-tokens-and-MCP). The forward authentication settings decide who signs in and are session only too. A token may still save the other ACME, Dynamic DNS and nginx fields, and a body that repeats the ACME server or the IP service or resolver value in use is accepted. A token reads settings without email addresses, names and account ids (`null`, listed in `token_hidden`), and the backend log hides the value of every secret variable of 8 or more characters.

## Webhooks

Webhooks (see [Notifications](Notifications#webhooks)) make NPMpro send requests to addresses an administrator chooses, so they are guarded like the mail server and more:

- Administrators only. Creating or editing a webhook and rotating its secret need a signed-in session, so an [API token](API-tokens-and-MCP) cannot point a webhook at a server of its own. A token with the Administrator switch can list, read the deliveries, send a test, redeliver and delete (delete needs Allow delete). A restore or merge of the Webhooks part of a backup needs a session too.
- The URL and the signing secrets are encrypted in the database. An answer of the API holds only a short hint of the address (scheme, host and port, cut at 200 characters, and the first 40 characters of the path, never a query) and whether a secret is set. The secret is shown once, when it is made, and never again. The URL, the secrets and the content of an event never reach the log, the audit log or an error text; the audit log records the name, the id, the events and the reason of a change.
- The outbound check runs on every attempt, not only when you save. Loopback, link-local (which includes the cloud metadata address), unspecified, multicast and reserved addresses are always refused, whatever the URL says. A host written as an IP address, also in the forms a browser accepts (a single number such as `2130706433`, hexadecimal or short forms), is read as the address it stands for and checked the same way. A name is resolved and every address of it must be allowed, and the connection goes to an address that was checked, so a name that changes its answer cannot slip through. A redirect is never followed.
- `https://` may reach any public host. `http://` may reach only private LAN addresses (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`).
- A request is signed, so a receiver can tell that it comes from your instance (see [Verifying a request](Notifications#verifying-a-request)). Each webhook has its own secret.
- At most 20 KB is sent and at most 2 KB of the answer is kept, with the address and the secrets removed.
- Backups: the URL and the secrets go into a backup only with secrets; without them a webhook is restored turned off, see [Backup and restore](Backup-and-restore#good-to-know).

## Password reset by mail

The reset is off by default. Turning it on lets anyone who controls a user's mailbox set that user's password, so the account is only as safe as the mailbox. Use a mailbox with two-factor sign-in, and keep the switch off on an instance whose mail reaches people you do not trust. See [Authentication](Authentication#password-reset-by-mail) for how to turn it on.

- **No account enumeration**: the request for a reset answers the same way for every address, and it answers before NPMpro looks the address up. An unknown address, a disabled user, an OIDC-only user and a real user cannot be told apart by the answer or by how long it takes.
- **Tokens**: the link carries 32 random bytes in the URL fragment (`#token=`), which a browser does not send to the server and which is not written to the access logs. NPMpro stores only the SHA-256 hash of the token, so a copy of the database does not contain a usable link. A link works once, for 30 minutes; a newer request, a password change (in the web UI, from the command line or by a backup merge that replaces the user), a change of the user's email address, disabling the user or turning the reset off ends it.
- **Limits**: 5 requests per 15 minutes from one IP address (per /48 for IPv6) across the three reset routes, and 3 mails per hour to one address. Over the IP limit the answer is 429 (Too many requests), the same for every address, so it tells nothing about the address. Over the address limit the answer stays the same and no mail is sent.
- **Sessions**: a reset signs out every session. Two-factor sign-in is kept, so the second factor still protects the account, and API tokens keep working; the notice mail shows how many are active, so you can revoke any you did not expect.
- **Notice**: every reset sends a mail to the user with the time, the address of the request and the number of active API tokens (see [Notifications](Notifications#account-mails)).
- Neither the clear token nor the link is logged, audited or kept after the mail is sent.

## The instance key

The instance key seals the secrets NPMpro stores: the values of saved DNS credentials and Dynamic DNS records, the mail password, the OIDC client secret, the MaxMind license key, the CrowdSec API key and captcha secret, webhook URLs and signing secrets, backup schedule passphrases, ACME EAB keys, two-factor secrets, the key behind the unique visitor hashes, and the password in `database.json`. Someone with a copy of the database and the key can read them. Someone with the database alone cannot.

By default the key is the file `/data/npmpro/secret.key`, so a copy of `/data` holds both. To keep them apart, set `SECRET_KEY` (or `SECRET_KEY_FILE`, for a Docker secret) and delete the key file: the key is then only in your compose secrets. A copy of the data folder does not open the secrets only when `/data/npmpro/retired-keys/` holds no key either: a rotation with a key file leaves the old keys there, so delete that folder too when you do not need those keys for old backups. See [Configuration](Configuration#secret_key).

At every start NPMpro checks that the key opens the saved secrets and refuses to start otherwise, so a lost key is never replaced by a new one without you knowing, see [The start check](Configuration#the-start-check). The command `secret-key.js` runs inside the container:

```bash
docker exec npmpro secret-key.js status
docker exec npmpro secret-key.js rotate
docker exec -it npmpro secret-key.js forget
```

It works while the start is refused. `status` shows where the key comes from, its id (a short hash, not the key), how many saved secrets of each kind exist and how many the key opens, whether `database.json` opens, the retired keys and how many instance backups are current, retired or unknown. The database it works on is shown first. It prints names, counts and ids, never a key or a value.

### Rotating the key

`rotate` replaces the key and seals every saved secret again, and the password in `database.json`. Before it changes anything it checks that the current key opens everything, so a rotation is refused while a value cannot be opened (run `forget` first). It then:

1. stops the backend for a moment (nginx keeps serving your hosts, only the web UI and the API are down);
2. writes `/data/backups/database/secret-key-<stamp>.json` (mode 600), a list of every saved sealed value as it was, with the id of the old key;
3. changes all values in one database transaction;
4. replaces `secret.key`, the check file and `database.json` and starts the backend again.

**With the key file** it makes the new key itself and keeps the old one in `/data/npmpro/retired-keys/<stamp>.key`, so automatic and scheduled backups made with the old key still restore and the JSON backup of the rotation can be put back. The key stays there while an instance backup or a `secret-key-*.json` backup needs it, see [Backup and restore](Backup-and-restore#instance-key-backups-and-a-rotation).

**With `SECRET_KEY`** you give the new key on stdin, as one line of base64. Nothing is written into `/data`, so no old key is kept there. The backend stays stopped after the rotation: put the new key in `SECRET_KEY` (or the file `SECRET_KEY_FILE` names) and recreate the container (a changed file needs only a restart). When saved secrets exist, the old key is refused at the next start with the message about a finished rotation (with none saved, the leftovers of the rotation are discarded and the old key just starts).

```bash
openssl rand -base64 32 | tee new-key.txt | docker exec -i npmpro secret-key.js rotate
```

Instance backups that were made with the old key no longer restore on this instance after an env key rotation. `rotate` names them first and asks you to run it again with `--yes`. Passphrase backups and backups without secrets are not affected.

When the process stops halfway (a crash, a power cut), nothing is lost: before the database change the old state stays, after it the next start finishes the rotation. If a rotation went wrong in another way, the JSON backup and the retired key put the old state back, see [Troubleshooting](Troubleshooting#putting-the-old-state-back-after-a-rotation).

## Notes on Cloudflare
- Using cloudflare proxy/tunnel before NPMpro (so between the users and NPMpro `users <=> cloudflare <=> NPMpro`) is strongly discouraged
- Why?
  - cloudflare acts like a "man in the middle" (if you want you can also call it a "wanted man-in-the-middle attack"), this means all traffic going from your users to you/from you to your users will be decrypted by cloudflare before being encrypted again and being forwarded to you/your users, if you want this is your decision (security, privacy, etc.)
  - many optimizations done by NPMpro will because of this only be used between cloudflare and NPMpro, so your users won't notice them
  - cloudflare overrides many things done/configured by NPMpro (like headers (including HSTS), HTTP/3 (QUIC), TLS settings and more), so you might need to configure them again in Cloudflare, but this is not always possible
  - cloudflare has a limit of 100MB per connection, so uploading/downloading big files may cause problems, if no chunking is used
  - because all data does not take direct way between your users and you, the connection time will increase
  - cloudflare only forwards/protects http(s) traffic on port 80/443 to you, services running on other ports/different protocols are not forwarded/protected (STUN/TURN/SSH)
  - cloudflare can't protect you if the attacker knows your real ip, as cloudflare only rewrites your dns entries to itself and then acts as a reverse proxy, direct ip connectings to you are not protected (use a firewall like ufw, make sure to allow 80/tcp and 443/tcp+udp for NPMpro, if possible don't open SSH and NPMpro GUI to the internet, but secure them behind a VPN like Wireguard)
  - if you need a WAF => use [crowdsec](CrowdSec)
  - if you want to use the "I'm under attack mode" to protect you from (ai) web scrapes => use [anubis](Forward-Authentication#anubis)
- What are reason for cloudflare?
  - The points above don't matter you (enough) and:
    - you depend on a not mentioned and unreplaceable feature of cloudflare
    - or you are under (a) DDoS-attack(s), which you can't handle yourself and the attacker does not know your real ip/does not use it to attack you, but instead your domain: you could use cloudflare as dns nameserver for your domain with the proxy disabled and only enable it if you are under an attack (only work if the attacker did not cache your real ip)
    - or you want to hide your IP and only expose http(s) services, but then: don't use NPMpro at all, install cloudflared and use cloudflare tunnels and point it directly to your upstreams, this way you can still manage everything in a GUI and you don't even need to expose any ports
- If you still want to use cloudflare proxy make sure to set `your domain => SSL/TLS => SSL/TLS encryption => Current encryption mode => Configure` to "Full (strict)"
- With Trust Cloudflare on, Cloudflare's `X-Forwarded-Proto` counts: with Flexible SSL the visitor's https reaches the upstream as https and Force HTTPS stops looping, but the link from Cloudflare to NPMpro is still plain http; prefer Full (strict).
- If you use cloudflare proxy and your local dns server resolves your domains directly to NPMpro (split dns/dns rewrites), make sure it also overrides or blocks (empty answer) their HTTPS (type 65) records, otherwise browsers may use the ECH config of cloudflare (public name `cloudflare-ech.com`) and the connection to NPMpro will fail, since NPMpro does not have the ECH keys of cloudflare
- Just using cloudflare as a dns nameserver provider for your domain is fine
- If you use cloudflare to forward mails to your inbox, note that cloudflare also acts as man-in-the-middle in this case
