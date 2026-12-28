# Privacy

For operators who write a privacy policy for sites behind NPMpro and want to know which connections the container makes.

## Hints for your privacy policy

**This is not legal advice**, and the list may be incomplete.

1. **Error logs.** NPMpro always writes the nginx error log (level `warn`, with client IPs) to the Docker logs. By default this is the only user data NPMpro creates.
2. **Log files.** With Write log files on (Settings, Logs & monitoring, or `LOGROTATE=true`, also while CrowdSec is enabled), the access, stream and error logs are written to disk, rotated daily and deleted after the set number of rotations. They hold client IPs, the host name and a request id. Formats: [`nginx.conf`](https://github.com/TheBlackBush/NPMpro/blob/main/rootfs/usr/local/nginx/conf/nginx.conf).
3. **TLS handshake log.** With it on (Settings, Logs & monitoring, or `NGINX_TLS_HANDSHAKE_LOG=true`), `tls.log` records the IP of every client whose handshake failed or was rejected on the default site or the admin UI.
4. **CrowdSec.** Unless you [disable sharing](https://docs.crowdsec.net/docs/next/configuration/crowdsec_configuration/#sharing), [this signal data](https://docs.crowdsec.net/docs/central_api/intro/#signal-meta-data) goes to CrowdSec. With context sharing on (the default for an engine enrolled in the console), the alert context goes too: the URI, the user agent and, for AppSec alerts, NPMpro's request id.
5. **Blocking.** Mention IP blocking (access lists, GeoIP filtering, CrowdSec block lists).
6. **GoAccess.** It reads the access logs and saves statistics for the days set in Keep report data (default 30). They hold client IPs, masked by default (anonymize level 1). With Resolve host names on (the default), visitor IPs are looked up in DNS.
7. **Traffic statistics** (Settings, Logs & monitoring, or `TRAFFIC_STATS`):
   - NPMpro reads the access log and stores counts per host, status class, country and network, and the bytes sent, for the retention time. The access log is written to disk while statistics are on.
   - Visitor IPs are stored only with "Show visitor IPs".
   - "Count unique visitors" (or `TRAFFIC_UNIQUE_VISITORS`) stores a hash of each visitor IP, not the IP. The hashes are pseudonymous: whoever can read `/data` could test all IPv4 addresses against them ([Visitor hashes](#visitor-hashes)).
   - GeoIP lookups are local: no visitor IP is sent to DB-IP or MaxMind.
8. **Live log.** The [Live log](Monitoring-Live-log#live-log) shows log lines to administrators and writes nothing to disk; the last 2000 lines of each log stay in memory for reconnects. Visitor IPs are always shown there, whatever "Show visitor IPs" says. Query strings and referrers are hidden by default and removed on the server, and the user name and password of a URL always are.
9. **PHP-FPM.** With the PHP-FPM option, its error logs also go to the Docker logs, with client IPs.
10. **Anything else you do with visitor data:** custom nginx or Lua modules, advanced configuration, your backends, proxies in front of NPMpro (such as Cloudflare), storage and duration, ads, analytics and contact requests. For Anubis see its [impressum page](https://anubis.techaro.lol/docs/admin/configuration/impressum).

Usually not needed:

- OCSP: some clients (such as Firefox) ask the certificate authority about a certificate that carries an OCSP URL. No data reaches you. Let's Encrypt certificates carry none.
- DNS: the nameservers of your domain see the requests of your users' DNS providers, not of your users.

## Connections of the container

| Connection | When |
|---|---|
| Your clients, upstreams and DNS server | Always |
| Your ACME and OCSP server | Certificates |
| GitHub | A signed-in user has the web UI open: a check for a new version, at most once an hour (sooner after a failed check) |
| Gravatar | Profile pictures, unless turned off in Settings, Advanced. A lookup by email address |
| Your OIDC provider | OIDC sign-in, and a button icon downloaded from a URL |
| PyPI | Certbot plugins are downloaded |
| Your DNS provider | ACME DNS challenges, and the [Dynamic DNS](DNS-Dynamic-DNS) and host record updates |
| ipify.org, icanhazip.com and ident.me | Public IP lookup of Dynamic DNS and host records. Change them with `DDNS_IPV4_SERVICES` and `DDNS_IPV6_SERVICES` |
| Your own public address | The reach probe of a host's DNS option |
| Your mail server (SMTP) | Notifications mail is sent |
| The URLs of your webhooks | Webhook events are delivered |
| api.zerossl.com | A ZeroSSL account is registered with an email address and no EAB keys |
| www.site24x7.com | The reachability check |
| Alpine package repositories | The built-in PHP-FPM and its extensions are installed |
| Cloudflare | Trust Cloudflare is on: their IP lists are downloaded |
| The CrowdSec LAPI (also for the CrowdSec tab of Monitoring; the URL is the LAPI URL in Settings, CrowdSec) | CrowdSec is enabled |
| Your captcha provider | CrowdSec captcha remediation |
| download.db-ip.com (through Cloudflare) | The DB-IP Lite provider is active (the default without MaxMind credentials). A plain HTTPS GET without account data downloads the country and ASN databases on a change, with "Update now" and every 7 days (a failed update is retried after 24 hours) |
| download.maxmind.com (and the storage location it redirects to) | GeoIP credentials are set. The GeoLite2 databases are downloaded on a change, with "Update now" and every 3 days (a failed update is retried after 24 hours) |

Please report other connections you see.

## Visitor hashes

Count unique visitors (Settings, Logs & monitoring, see [Monitoring](Monitoring#traffic)) stores the hash of a visitor IP once per host and UTC day, never the IP. The hash is the first 16 bytes of an HMAC-SHA256 of the IP. The key is random, created once and stored encrypted in the database, and it never leaves the server. A mark next to the hash says whether the address was on the local network, a Tailscale address or neither, for [Hide local traffic](Monitoring#hide-local-traffic). The same visitor has the same hash on every host and day, so the 7 and 30 day ranges count a visitor once. An IPv4-mapped IPv6 address counts as IPv4. Other IPv6 addresses count per /64 network, so one device that changes its address counts once and several users on the same /64 count as one. The hashes are kept for the traffic retention days, and turning the setting off deletes them.

## GeoIP and map credits

Both providers ask for a credit. NPMpro shows the credit of the active provider under the traffic map, in Settings, GeoIP and in the country rules of a host window, and the footer credits both providers:

- DB-IP Lite: "IP Geolocation by DB-IP" under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- MaxMind GeoLite2: "This product includes GeoLite Data created by MaxMind, available from https://www.maxmind.com."

The GeoLite2 license asks you to delete copies older than 30 days: remove MaxMind files you no longer use.

The country shapes of the maps come from [world-atlas](https://github.com/topojson/world-atlas) (Natural Earth, public domain) and are drawn with [react-simple-maps](https://github.com/zcreativelabs/react-simple-maps) (MIT).
