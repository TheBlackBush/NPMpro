# Privacy

Hints for your privacy policy and the connections the container makes.

## Hints for Your Privacy Policy
**Note: This is not legal advice. The following points are intended to give you hints and help you identify areas that may be relevant to your privacy policy. This list may not be complete or correct.**
1. NPMpro **always** writes the nginx error logs to your Docker logs; it uses the error level “warn” (so every error nginx and the nginx modules mark as error level “warn” or higher will be logged), as it contains user information (like IPs) you should mention it in your privacy policy. With the default installation no user data should leave your system because of NPMpro (except for data sent to your backends, as this is the task of a reverse proxy), this should be the only data created by NPMpro containing user information by default.
2. If you turn on Write log files (Settings, Logs & monitoring, or `LOGROTATE=true`), or enable CrowdSec (which turns Write log files on while it is enabled), the access, stream and error (also level “warn”) logs will be written to your disk and rotated daily and deleted based on your set number of set rotations. The access logs use these formats: [http](https://github.com/TheBlackBush/NPMpro/blob/develop/rootfs/usr/local/nginx/conf/nginx.conf) and [stream](https://github.com/TheBlackBush/NPMpro/blob/develop/rootfs/usr/local/nginx/conf/nginx.conf). These include user information (like IPs), so make sure to also mention that these exist and what you are doing with them. The access log also holds the host name nginx matched and a request id. If you also turn on the TLS handshake log (Settings, Logs & monitoring, or `NGINX_TLS_HANDSHAKE_LOG=true`), nginx writes `tls.log` (level “info”, rotated like the other logs): the IP of every client whose TLS handshake failed or was rejected on the default site or the admin UI, and other info lines of these two with client IPs. Mention it like the other logs.
3. If you use crowdsec, and you do **not** [disable sharing in crowdsec](https://docs.crowdsec.net/docs/next/configuration/crowdsec_configuration/#sharing), you need to mention that [this](https://docs.crowdsec.net/docs/central_api/intro/#signal-meta-data) is sent to crowdsec in your privacy policy. NPMpro keeps the bouncer settings, including the CrowdSec API key, in `/data/npmpro/crowdsec.conf` (mode 600). With context sharing on (the default for an engine enrolled in the CrowdSec console), the alert context is sent too: for example the URI, the user agent and, for AppSec alerts, NPMpro's request id.
4. If you're blocking IPs, for example, using access lists, GeoIP filtering, or CrowdSec block lists, make sure to mention this as well.
5. If GoAccess is enabled, it processes the access logs to generate statistics, which are saved on disk for the time set in Keep report data (default 30 days). These statistics include user information (like IPs, masked by default with anonymize level 1), so make sure to also mention this. With Resolve host names on (the default) the visitor IPs are also looked up in DNS.
6. If you enable traffic statistics (Settings, Logs & monitoring, or `TRAFFIC_STATS`), NPMpro reads the access log and stores counts per host, status class, country and network (and the bytes sent) for the set retention time. Visitor IPs are only stored if you also enable "Show visitor IPs". If you enable "Count unique visitors" (or `TRAFFIC_UNIQUE_VISITORS`), NPMpro additionally stores a keyed, truncated hash of each visitor IP per host and day (not the IP itself, the key never leaves the server) for the set retention time. The hash depends only on the IP (and the server's key), so the same visitor has the same hash on every host and day for the retention period; this is what lets the 7 and 30 day ranges count a visitor once. The hashes are pseudonymous, not anonymous: whoever can read the data folder (the database and the key both live under `/data`) could test all IPv4 addresses against them and recover the IPs. You may want to mention it, especially if your sites are used by others. The access log itself is written to disk while statistics are on and rotated like with Write log files. GeoIP lookups happen locally from the database files on disk, no visitor IP is sent to DB-IP or MaxMind. How the hash is made: [Visitor hashes](#visitor-hashes).
7. The live log (see [Monitoring](Monitoring-Live-log#live-log)) shows administrators log lines on screen and writes nothing to disk; the last 2000 lines of each log stay in memory for reconnects. Visitor IPs are always shown to administrators there, whatever "Show visitor IPs" says. Query strings and referrers are hidden by default and removed on the server; the user name and password of a URL are always removed. Mention it if administrators other than you use the page. The backend log in the Live log tab is scrubbed of secrets before it is kept in memory; nothing is written to disk.
8. If you use the PHP-FPM option, error logs from PHP-FPM will also be written to Docker logs. These include user information (like IPs), so make sure to also mention this.
9. If you collect any user information (like through other custom nginx modules, modules you can load via environment variables, lua scripts, etc.), also mention it.
10. If you use anubis, see here: https://anubis.techaro.lol/docs/admin/configuration/impressum
11. If you do any extra custom/advanced configuration/modification, which is in someway related to the users data, then yes, keep in mind to also mention this.
12. Anything else you do with the users data, should also be mentioned. (Like what your backend does or any other proxies in front of NPMpro (like cloudflare, still not recommended), how data is stored, duration, ads, analytic tools, how data is handled if they contact you, by who/which provider, etc.)
13. This probably does not need to be mentioned, but you can include it if you want to be thorough (note: this does not apply if you're using Let's Encrypt, as they no longer support OCSP): Some clients (like Firefox) send OCSP requests to the certificate authority (CA) by default if the CA includes OCSP URLs in the certificate. This behavior can be disabled by users in Firefox. It likely does not need to be mentioned, as no data is sent to you, the client communicates directly with the CA. The check is initiated by the client itself; it's neither requested nor required by you. Your certificate simply indicates that the client can perform this check if it chooses to.
14. Also optional and likely not required: Some information about the data stored by the nameservers running your domain. This should not be required, since in most cases there's a provider between the users and your nameserver acting as a proxy. This means the DNS requests of your users are hidden behind their provider. It’s the provider who should explain to their users how they handle data in their role as a "DNS proxy."

## What connections can be expected from the NPMpro container?

- to your clients
- to your upstreams
- to your dns server for name resolution
- to your acme/ocsp server
- to github for an hourly update check
- if not turned off (Settings, Advanced) gravatar for profile pictures (only to look for a photo of the user's email address; without one NPMpro draws the user's initials)
- if used to your OIDC
- if used to pypi to download certbot plugins
- if used to your dns provider for acme dns challenges
- if used to www.site24x7.com for the reachability check
- if enabled to the alpine package repositories to install the inbuilt php-fpm and its extensions
- if Trust Cloudflare is on, to cloudflare to download their IPs
- if enabled to the crowdsec (container) lapi (also for the CrowdSec tab of the Monitoring page, the URL is the LAPI URL in Settings, CrowdSec)
- if the DB-IP Lite provider is active (the default without MaxMind credentials) to download.db-ip.com (served through Cloudflare) to download the DB-IP Lite country and ASN databases: a plain HTTPS GET with no account data, when the provider or the databases are changed, when "Update now" is used, and every 7 days (a failed automatic update is retried after 24 hours). Switching to MaxMind or deselecting both DB-IP databases stops it.
- if GeoIP credentials are set to download.maxmind.com (and the storage location it redirects to) to download the GeoLite2 databases: when the credentials or editions are changed, when "Update now" is used, and every 3 days (a failed automatic update is retried after 24 hours)
- if enabled to your captcha provider for the crowdsec captcha remediation
- if you see more/others please report them

## Visitor hashes

Count unique visitors (Settings, Logs & monitoring, see [Monitoring](Monitoring#traffic)) stores one hash per visitor, host and UTC day, never the IP. The hash is the first 16 bytes of an HMAC-SHA256 of the visitor IP. The key is random, created once and stored encrypted in the database, and it never leaves the server. An IPv4-mapped IPv6 address counts as IPv4. Other IPv6 addresses count per /64 network, so one device that changes its address counts once and several users on the same /64 count as one. The hashes are kept for the traffic retention days, and turning the setting off deletes them.

## GeoIP and map credits

Both providers ask for a credit. NPMpro shows the credit of the active provider under the traffic map, in Settings, GeoIP and in the country rules of a host window, and the footer credits both providers:

- DB-IP Lite: "IP Geolocation by DB-IP" under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- MaxMind GeoLite2: "This product includes GeoLite Data created by MaxMind, available from https://www.maxmind.com."

The GeoLite2 license asks you to delete copies older than 30 days, so remove MaxMind files you no longer use.

The country shapes of the maps come from [world-atlas](https://github.com/topojson/world-atlas) (Natural Earth, public domain) and are drawn with [react-simple-maps](https://github.com/zcreativelabs/react-simple-maps) (MIT).
