# Configuration: Settings table

Part of [Configuration](Configuration).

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

The proxies in Trusted proxy IPs (and Cloudflare's ranges with Trust Cloudflare) are also trusted for `X-Forwarded-Proto` (`http` or `https` only): the upstream gets their value, and Force HTTPS, HSTS and redirection hosts that keep the scheme (Scheme "keep") follow it, so a TLS-terminating proxy or tunnel in front of NPMpro no longer causes a redirect loop. Other clients keep the connection's own scheme. Loopback and unix peers are not trusted for X-Forwarded-Proto: a TLS-terminating proxy on the same host (127.0.0.1) must be added to Trusted proxy IPs. With PROXY protocol listeners, the address that must be trusted is the load balancer's (the connection's peer), not the client address from the PROXY header. `X-Forwarded-Proto` is the only forwarding header whose value NPMpro takes from a trusted proxy (`X-Forwarded-For` only gives the client address); the others are rewritten or removed, see [Headers from clients](Security-Network-and-TLS#headers-from-clients).

Pin workers to CPUs is off by default (the kernel places the nginx workers). **Automatic** binds the workers in turn to the CPUs the container may use (`Cpus_allowed_list` in `/proc/self/status`, also inside a Docker `--cpuset-cpus`). **Custom CPUs** takes a list such as `16-19` or `16,18,20`, and a save is refused when the list names CPUs the container may not use. A stored list is cut to the allowed CPUs when nginx starts or reloads; when nothing is left (or the CPU list cannot be read), nothing is pinned and the log says so once.

Turning on post-quantum only (by `NGINX_FORCE_X25519MLKEM768` or in Settings) overrides `NGINX_DISABLE_TLS12` and `NGINX_TRUST_SECPR1`; the stored TLS 1.2 and P curve settings are not changed.

The five `DDNS_*` variables configure the dynamic DNS updater (see [DNS](DNS)). An invalid value never stops the container: it is ignored with a warning in the log, and the stored setting or the default applies, with the field unlocked.

Changes that need an nginx reload are tested with `nginx -t` first: if the test fails, nothing is saved, the previous files are kept and the nginx message is shown.

## DNS resolver

The resolver is the DNS server nginx uses for upstream names, such as a proxy host's forward host. Set it in Settings, nginx, DNS resolver, or with `NGINX_RESOLVER`, `NGINX_RESOLVER_HOSTS`, `NGINX_RESOLVER_IPV6` and `NGINX_RESOLVER_VALID`. Empty servers mean the container's own resolvers. Addresses you set replace them, so a name only they know (another container on a Docker network, 127.0.0.11) is no longer found unless one of your servers answers it. A save warns about an address that does not answer and still saves. A custom `http.conf` or `stream.conf` must not add a `resolver` line.
