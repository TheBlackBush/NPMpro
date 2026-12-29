# Features

What NPMpro offers, grouped by topic. Each line links to the page that explains it.

## Proxy and hosts
- Proxy hosts, redirection hosts, 404 hosts and streams (TCP and UDP), managed in the web UI: [Usage: Hosts](Usage-Hosts)
- HTTP/3 (QUIC), which needs the https port exposed over udp: [Installation](Installation)
- gRPC, proxy protocol, and serving files or PHP directly: [Usage: Hosts](Usage-Hosts), [Host options](Host-options), [PHP](PHP)
- load balancing over several upstream servers for a proxy host, a custom location or a stream: [Load balancing](Load-balancing)
- rate limiting per client address for hosts and their locations, and a connection limit for streams: [Rate limiting](Rate-limiting)
- zstd, brotli and gzip compression of answers, or the upstream's own with a host option: [Host options](Host-options#behaviour)
- internationalized domain names stored as punycode: [DNS](DNS#domains)
- the pages visitors see on errors, maintenance, access denials and bans, in 13 languages: [Landing pages](Landing-pages)

## TLS and certificates
- TLS defaults: a patched nginx built with aws-lc, enforced cipher and curve order, certificate compression and optional encrypted client hello: [Security: Network and TLS](Security-Network-and-TLS)
- short-lived Let's Encrypt certificates by default, and other ACME servers (ZeroSSL, Google Public CA, your own) with OCSP stapling and Must-Staple: [Security: Network and TLS](Security-Network-and-TLS#acme-servers)
- the DNS challenge with many providers and saved DNS credentials, stored encrypted: [DNS](DNS#dns-challenge), [Instance key](Instance-key)
- custom certificates, and mTLS with client certificates per host: [Usage: Hosts](Usage-Hosts)

## DNS
- the domains each DNS credential manages, fetched from the provider, and name suggestions while you type: [DNS](DNS#domains)
- dynamic DNS that keeps a name pointed at the public address of this instance: [Dynamic DNS](DNS-Dynamic-DNS)
- DNS records for a host's names, created and removed with the host: [Host records](DNS-Host-records)
- which provider supports which feature: [DNS providers](DNS-providers)

## Security
- [CrowdSec](CrowdSec) support, including AppSec (WAF) and bot detection
- security headers always sent, fingerprinting headers stripped: [Security](Security)
- several access lists per host and per location: [Usage: Hosts](Usage-Hosts)
- geoblocking by country in access lists: [Geoblocking](Security-Geoblocking)
- the web UI over https with a CSP, an httpOnly cookie and rate limits: [Security](Security)
- no log files on disk unless you turn on Write log files: [Configuration: Settings table](Configuration-Settings-table)

## Authentication and API
- sign-in with OIDC for the web UI, with automatic account creation, and two-factor authentication (TOTP): [Authentication](Authentication)
- password and MFA reset from the command line: [Authentication](Authentication#if-you-are-locked-out)
- forward authentication (auth_request) built in for Anubis, Tinyauth, oauth2-proxy, VoidAuth, Authelia and authentik: [Forward authentication](Forward-Authentication), [Providers](Forward-Authentication-Providers)
- API tokens for scripts, and the API reference inside the web UI: [API tokens and MCP](API-tokens-and-MCP)
- an MCP server so an AI assistant can manage hosts, certificates and more with a token: [MCP server](MCP-server)

## Monitoring and notifications
- traffic statistics per host and the active CrowdSec bans: [Monitoring](Monitoring)
- GeoIP databases that NPMpro downloads itself, from DB-IP Lite (the default, no account) or MaxMind GeoLite2: [Monitoring](Monitoring#geoip)
- the GoAccess log report: [Monitoring](Monitoring#goaccess)
- a live view of the nginx and backend logs, and an API to read it: [Live log](Monitoring-Live-log), [Live log API](Monitoring-Live-log-API)
- mail alerts, account mails and webhooks: [Notifications](Notifications)

## Data and operations
- most settings in the web UI, with an environment variable winning and locking the field: [Configuration](Configuration)
- backups of hosts, certificates, users and settings to one file, on a schedule or by hand, and restore or merge: [Backup and restore](Backup-and-restore)
- moving between SQLite, MySQL, MariaDB and PostgreSQL, and a database copy before upgrades: [Database](Database)
- the audit log, and users with permissions per section: [Usage: Settings and users](Usage-Settings-and-users)
- a light, dark or system theme, a top bar or sidebar layout, and a Ctrl+K search over pages, hosts, streams, certificates and access lists: [Usage](Usage#appearance-and-navigation)
- an Alpine based image: [Installation](Installation)
- the commented variables of the [compose.yaml](https://github.com/TheBlackBush/NPMpro/blob/main/compose.yaml)
