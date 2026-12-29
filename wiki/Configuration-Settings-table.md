<!-- wiki-check: long -->
# Configuration: Settings table

For administrators who look up the variable of a setting and when a change applies. Part of [Configuration](Configuration).

A set variable always locks its field (see [Configuration](Configuration#three-rules)). A value outside the list or range that a row names keeps NPMpro from starting (the log names the variable), except for the `DDNS_*` variables and `GEOIP_PROVIDER`, which are ignored with a warning. The Applies column says when a saved setting takes effect:

- **immediately**, or **on save**: right after you save.
- **on save, with an nginx reload**: nginx tests the new files with `nginx -t` first. If the test fails, nothing is saved, the previous files are kept and the nginx message is shown.
- **to the next certificate**: used for the next certificate that is issued.
- **after a restart**: the container reads it at start, restart it with `docker restart npmpro`.

| Settings page | Field | Variable | Applies |
|---|---|---|---|
| Certificates & TLS | ACME account (CA, email, EAB keys) | `ACME_SERVER`, `ACME_EMAIL`, `ACME_EAB_KID` + `ACME_EAB_HMAC_KEY` | on Connect (the account registers; a CA that cannot be reached can be saved anyway and registers at the next certificate request) |
| Certificates & TLS | Key type | `ACME_KEY_TYPE` | to the next certificate |
| Certificates & TLS | Key size (an RSA size needs `ACME_KEY_TYPE=rsa`; `ACME_KEY_SIZE` alone is an ECDSA curve) | `ACME_KEY_SIZE` | to the next certificate |
| Certificates & TLS | ACME profile | `ACME_PROFILE` | to the next certificate (the list shows the profiles the CA offers) |
| Certificates & TLS | OCSP Must-Staple | `ACME_MUST_STAPLE` | to the next certificate |
| Certificates & TLS | Verify the ACME server certificate | `ACME_SERVER_TLS_VERIFY` | to the next certificate |
| Certificates & TLS | Renewal check interval (hours, 1 to 499, default 3) | `CERTBOT_RUN_INTERVAL` | immediately |
| Certificates & TLS | Warn before expiry: days before expiry a certificate counts as expiring soon (at most a third of its lifetime) | `CERT_WARNING_DAYS` (1 to 60, default 14) | immediately |
| Certificates & TLS | OCSP stapling for ACME certificates | `ACME_OCSP_STAPLING` | on save, with an nginx reload |
| Certificates & TLS | OCSP stapling for custom certificates | `CUSTOM_OCSP_STAPLING` | on save, with an nginx reload |
| Certificates & TLS | Default certificate: Certificate for unknown hosts and the web UI | `DEFAULT_CERT_ID` | on save, with an nginx reload |
| Certificates & TLS | ECH key rotation interval | `ECH_ROTATION_INTERVAL` | immediately |
| Network | Trusted proxy IPs | `TRUST_IP` | on save, with an nginx reload |
| Network | Trust Cloudflare | `TRUST_CLOUDFLARE` | on save, with an nginx reload |
| Network | Redirect all HTTP to HTTPS (default off, see [Security: Network and TLS](Security-Network-and-TLS#redirect-all-http-to-https)) | `REDIRECT_HTTP_TO_HTTPS` (`true` or `false`) | on save, with an nginx reload |
| Forward authentication | Anubis, Tinyauth, OAuth2 Proxy, VoidAuth, Authelia and Authentik upstream | `AUTH_REQUEST_<PROVIDER>_UPSTREAM` (`ANUBIS`, `TINYAUTH`, `OAUTH2PROXY`, `VOIDAUTH`, `AUTHELIA`, `AUTHENTIK`) | on save, with an nginx reload |
| Forward authentication | Custom Anubis images | `AUTH_REQUEST_ANUBIS_USE_CUSTOM_IMAGES` | on save, with an nginx reload |
| Logs & monitoring | Write log files | `LOGROTATE` | on save, with an nginx reload |
| Logs & monitoring | Log format (Classic or JSON; JSON on new installs, Classic on existing installs: switch those to JSON once CrowdSec reads the log with the NPMpro collection, see [CrowdSec](CrowdSec-Log-format#json-log-format-and-the-npmpro-parser)) | `NGINX_LOG_FORMAT` (`classic` or `json`) | on save, with an nginx reload |
| Logs & monitoring | TLS handshake log (needs Write log files, off while `LISTEN_PROXY_PROTOCOL_HTTPS` is on, see [CrowdSec](CrowdSec-TLS-handshake-log#tls-handshake-log)) | `NGINX_TLS_HANDSHAKE_LOG` (`true` or `false`) | on save, with an nginx reload |
| Logs & monitoring | Log rotations kept | `LOGROTATIONS` | immediately |
| Logs & monitoring | GoAccess report | `GOA` | after a restart |
| Logs & monitoring | GoAccess options (keep report data, anonymize visitor IPs, drop query strings, full operating system versions, resolve host names) | `GOACLA` (one variable for all of them) | after a restart |
| Logs & monitoring | Traffic statistics, keep statistics for, show visitor IPs, count unique visitors, visitor limit per host and day | `TRAFFIC_STATS`, `TRAFFIC_RETENTION_DAYS`, `TRAFFIC_SHOW_IPS`, `TRAFFIC_UNIQUE_VISITORS`, `TRAFFIC_VISITORS_CAP` | on save |
| Logs & monitoring | Local traffic: hide local network traffic, also hide Tailscale traffic (both default off, the second needs the first, see [Hide local traffic](Monitoring#hide-local-traffic)) | `TRAFFIC_HIDE_LOCAL`, `TRAFFIC_HIDE_TAILSCALE` (`true` or `false`) | on save |
| Logs & monitoring | Live log, Lines shown on open (0 to 1000, default 200) | `LIVE_LOG_HISTORY` (0 to 1000; up to 4 digits are accepted and above 1000 counts as 1000) | on save |
| GeoIP | Provider (DB-IP Lite or MaxMind GeoLite2), DB-IP databases, MaxMind account ID, license key, databases | `GEOIP_PROVIDER` (`dbip` or `maxmind`), `GEOIP_DBIP_EDITIONS` (`Country` and `ASN`, space separated), `GEOIP_ACCOUNT_ID`, `GEOIP_LICENSE_KEY`, `GEOIP_EDITIONS` (space separated, for example `GeoLite2-Country GeoLite2-ASN`, `GeoLite2-City` optional). In both edition lists unknown names are ignored; if none is valid, the variable is ignored and the field stays editable | on save (the download starts) |
| Landing pages | Default site (congratulations, 404, 444, redirect or custom HTML), the pages for errors, access and CrowdSec, and the visit time on the pages (UTC, local, or local and UTC) | `INITIAL_DEFAULT_PAGE` (first start only), `BAN_TEMPLATE_PATH` and `CAPTCHA_TEMPLATE_PATH` (set from Landing pages) | on save, with an nginx reload |
| CrowdSec | Enable the bouncer, LAPI URL, API key, AppSec URL | `CROWDSEC_ENABLED`, `CROWDSEC_LAPI_URL`, `CROWDSEC_API_KEY`, `CROWDSEC_APPSEC_URL` | on save, with an nginx reload |
| Authentication | Issuer URL, client ID, client secret, redirect domain, require a verified email, disable password login, skip two-factor after OIDC | `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_REDIRECT_DOMAIN`, `OIDC_REQUIRE_VERIFIED_EMAIL`, `OIDC_DISABLE_PASSWORD`, `OIDC_SKIP_MFA` | on save |
| Authentication | Allow password reset by mail (default off; needs mail, a public URL and password sign-in, see [Authentication](Authentication#password-reset-by-mail)) | `PASSWORD_RESET` (`true` or `false`) | on save |
| nginx | Worker processes, worker connections (the open file limit of nginx follows it, up to the container's hard limit), worker shutdown timeout (default `1h`, see [Configuration](Configuration#reloads-and-long-connections)) | `NGINX_WORKER_PROCESSES`, `NGINX_WORKER_CONNECTIONS`, `NGINX_WORKER_SHUTDOWN_TIMEOUT` | on save, with an nginx reload |
| nginx | Pin workers to CPUs | `NGINX_CPU_AFFINITY` (`off`, `auto` or a CPU list such as `16-19`, `16,18,20`) | on save, with an nginx reload |
| nginx | Log requests for missing files | `NGINX_LOG_NOT_FOUND` | on save, with an nginx reload |
| nginx | TLS 1.2, NIST P curves (secp521r1, secp384r1, secp256r1), RSA PKCS#1 signature algorithms | `NGINX_DISABLE_TLS12` (inverted), `NGINX_TRUST_SECPR1`, `NGINX_TRUST_RSA_PKCS1` | on save, with an nginx reload |
| nginx | Post-quantum only (X25519MLKEM768): turns TLS 1.2 and the NIST P curves off and locks them | `NGINX_FORCE_X25519MLKEM768` | on save, with an nginx reload |
| nginx | Modules: njs, LDAP, NTLM, virtual host traffic status | `NGINX_LOAD_NJS_MODULE`, `NGINX_LOAD_LDAP_MODULE`, `NGINX_LOAD_NTLM_MODULE`, `NGINX_LOAD_VHOST_TRAFFIC_STATUS_MODULE` | on save, with an nginx reload |
| nginx | DNS servers for upstream names, space separated (IPv4 or [IPv6], optional :port, at most 8). Empty (the default): the container's /etc/resolv.conf | `NGINX_RESOLVER` | on save, with an nginx reload |
| nginx | Answer names from /etc/hosts (default `true`) | `NGINX_RESOLVER_HOSTS` | on save, with an nginx reload |
| nginx | Ask for IPv6 addresses too (default `true`) | `NGINX_RESOLVER_IPV6` | on save, with an nginx reload |
| nginx | How long nginx keeps an answer: seconds, or parts with units such as `30s`, `5m` or `1h30m` (never `ms`, not a bare `0`). Empty (the default): the record's TTL; `0s` or another zero such as `0m` means the same as empty | `NGINX_RESOLVER_VALID` | on save, with an nginx reload |
| Dynamic DNS | Check every (default `5m`): a time from `1m` to `24h` such as `5m` or `1h30m` | `DDNS_PERIOD` | immediately |
| Dynamic DNS | Least time between two writes of one record (default `5m`): a time from `1m` to `24h` | `DDNS_COOLDOWN` | immediately |
| Dynamic DNS | Services that tell the public IPv4 address, space separated, `https://` only, 2 to 10 (a new address needs a second service to confirm it). Default `https://api.ipify.org https://ipv4.icanhazip.com https://v4.ident.me` | `DDNS_IPV4_SERVICES` | immediately |
| Dynamic DNS | Services that tell the public IPv6 address, same format. Default `https://api6.ipify.org https://ipv6.icanhazip.com https://v6.ident.me` | `DDNS_IPV6_SERVICES` | immediately |
| Dynamic DNS | DNS servers for the check of a record's name, space separated (IPv4 or [IPv6], optional :port, at most 8). Empty (the default): the container's resolver. Use it when your network answers your own names with a LAN address | `DDNS_RESOLVER` | immediately |
| Notifications | Mail server host | `SMTP_HOST` | on save |
| Notifications | Port (1 to 65535, default `587`) | `SMTP_PORT` | on save |
| Notifications | Security: STARTTLS (default), TLS or None | `SMTP_SECURITY` (`starttls`, `tls` or `none`) | on save |
| Notifications | Verify certificate (on by default) | `SMTP_VERIFY_TLS` (`true` or `false`) | on save |
| Notifications | User and password | `SMTP_USERNAME`, `SMTP_PASSWORD` (or `SMTP_USERNAME_FILE`, `SMTP_PASSWORD_FILE`) | on save |
| Notifications | Sender name, sender address, reply-to | `SMTP_FROM_NAME`, `SMTP_FROM`, `SMTP_REPLY_TO` | on save |
| Notifications | Public URL: the https address of NPMpro, origin only | `PUBLIC_URL` | on save |
| Notifications | Default mail language (default `en`) | `MAIL_LANGUAGE` (`en`, `de`, `zh`, `fr`, `es`, `pt`, `ru`, `it`, `nl`, `pl`, `ja`, `ko` or `uk`) | on save |
| Notifications | Also send mail alerts to: a comma list of at most 20 plain addresses, none by default | `ALERT_ADDRESSES` (for example `ops@example.com,oncall@example.com`; no space, `<`, `>` or quote inside an address) | on save |
| Notifications | Invitations: offer to mail new users a link to choose a password (default on; needs mail, a public URL and password sign-in, see [Users](Usage-Settings-and-users#invitations)) | `MAIL_INVITATIONS` (`true` or `false`) | on save |
| Notifications | Account notices: mail users when their password or address changes, MFA is turned off or new backup codes are made (default on, see [Notifications: Mail](Notifications-Mail#account-mails)) | `MAIL_ACCOUNT_NOTICES` (`true` or `false`) | on save |
| Advanced | Format nginx configs | `DISABLE_NGINX_BEAUTIFIER` (inverted) | immediately |
| Advanced | Gravatar profile pictures (a real photo only; a user without one, or with Gravatar off, gets their initials drawn by NPMpro) | `DISABLE_GRAVATAR` (inverted) | immediately (a user's picture is refreshed when the user is created (also by the first OIDC sign-in) or saved) |
| Advanced | Time zone | `TZ` | after a restart |

`X-Forwarded-Proto` from a trusted proxy (Trusted proxy IPs, or Trust Cloudflare) is passed on and decides the scheme: see [X-Forwarded-Proto behind a proxy](Security-Network-and-TLS#x-forwarded-proto-behind-a-proxy).

## HTTP and HTTPS ports

These variables have no field in Settings. NPMpro reads them at start: recreate the container after a change.

| Variable | What it does | Default |
|---|---|---|
| `HTTP_PORT` | Port nginx listens on for http. With another port than 80 at your public address the HTTP challenge of certificates fails, use the DNS challenge then | `80` |
| `HTTPS_PORT` | TCP and UDP port nginx listens on for https | `443` |
| `DISABLE_HTTP` | `true`: nginx does not listen for http, so nothing is redirected and the HTTP challenge does not work | `false` (`true` with `NC_AIO=true`) |

## Notes on the table

- **Pin workers to CPUs** is off by default. **Automatic** binds the nginx workers to the CPUs the container may use. **Custom CPUs** takes a list such as `16-19` or `16,18,20`, and a save naming CPUs the container may not use is refused. A stored list is cut to the allowed CPUs when nginx starts.
- **Post-quantum only** (by `NGINX_FORCE_X25519MLKEM768` or in Settings) overrides `NGINX_DISABLE_TLS12` and `NGINX_TRUST_SECPR1`. The stored TLS 1.2 and P curve settings are not changed.
- **The five `DDNS_*` variables** configure the dynamic DNS updater (see [DNS](DNS)). An invalid value never stops the container: it is ignored with a warning in the log, and the stored setting or the default applies, with the field unlocked.

## DNS resolver

The resolver is the DNS server nginx uses for upstream names, such as a proxy host's forward host. Set it in Settings, nginx, DNS resolver, or with `NGINX_RESOLVER`, `NGINX_RESOLVER_HOSTS`, `NGINX_RESOLVER_IPV6` and `NGINX_RESOLVER_VALID`. Empty servers mean the container's own resolvers. Addresses you set replace them, so a name only they know (another container on a Docker network, 127.0.0.11) is no longer found unless one of your servers answers it. A save warns about an address that does not answer and still saves. A custom `http.conf` or `stream.conf` must not add a `resolver` line.
