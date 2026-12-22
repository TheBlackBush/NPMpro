# Compatibility

What NPMpro needs to run, what it adds to Nginx Proxy Manager and what behaves differently.

## Requirements

- Supported: amd64 with x86-64-v2 or newer (check: `/lib/ld-linux-x86-64.so.2 --help`; plain x86-64 is not supported) and arm64. 32-bit and other architectures are not supported.
- NPMpro is built and tested for Docker (CI builds the image and checks that it starts healthy); Podman should work. Running it inside LXC works but is discouraged: run Docker or Podman on the host or in a VM instead.
- SQLite is the default and recommended. MySQL, MariaDB and PostgreSQL work (MySQL and PostgreSQL are tested in CI); Settings, Database moves an instance between them (see [Database](Database)).
- The web UI uses https instead of http and needs a current browser, see [Installation](Installation#requirements).

## What NPMpro adds

Compared with Nginx Proxy Manager 2.17.1 (November 2026), these features are built into NPMpro. Some of them can be added to Nginx Proxy Manager with custom nginx config; in NPMpro they are settings. [Features](Features) has the full list.

| Topic | NPMpro adds |
|---|---|
| Protocols | HTTP/3, zstd and brotli compression, and optional [encrypted client hello](Security-Network-and-TLS#encrypted-client-hello-ech) |
| Attack protection | A [CrowdSec](CrowdSec) bouncer with AppSec (WAF) support; the CrowdSec engine runs in its own container |
| Access control | [Country rules](Security-Geoblocking), [client certificates](Usage-Hosts) (mTLS), and several access lists per host and location |
| Traffic control | [Rate limiting](Rate-limiting) and [load balancing](Load-balancing), set in the host window |
| Signing in | [OIDC](Authentication#oidc-login) for the web UI, and [forward authentication](Forward-Authentication) for your services |
| Certificates | A choice of [certificate authority](Security-Network-and-TLS#acme-servers) per certificate, and saved [DNS credentials](DNS-Credentials) shared by several certificates |
| DNS | [Dynamic DNS](DNS-Dynamic-DNS), and [DNS records](DNS-Host-records) created and removed with a host |
| Monitoring | [Traffic statistics](Monitoring#traffic), and [mail alerts and webhooks](Notifications) |
| Automation | [API tokens](API-tokens-and-MCP) with their own permissions, and an [MCP server](MCP-server) |
| Data | [Backup and restore](Backup-and-restore) in the web UI, and [moves between databases](Database#moving-to-another-database) |
| Visitor pages | [Landing pages](Landing-pages) for errors, maintenance and bans, in the visitor's language |

## What behaves differently

If you come from Nginx Proxy Manager, read these before you move. The steps are in [Migrating from Nginx Proxy Manager](Migrating-from-Nginx-Proxy-Manager).

- NPMpro does not trust Cloudflare until you turn on Trust Cloudflare (Settings, Network, or `TRUST_CLOUDFLARE=true`); read [this](Security-Network-and-TLS#cloudflare-checklist) first.
- route53 and `certbot-dns-multi` are not supported as DNS challenge providers, so certificates that use one of them do not renew. A certificate of ip-projects.de must be recreated with NPMpro's provider ip-projects.
- Amazon CloudFront IPs cannot be trusted automatically, even with Trust Cloudflare on.
- These certbot DNS plugins were replaced, so certificates that use one of them do not renew and must be recreated: `certbot-dns-he`, `certbot-dns-dnspod`, `certbot-dns-online`, `certbot-dns-powerdns` and `certbot-dns-do`. The same goes for `certbot-dns-dreamhost`, whose provider has a new API; `certbot-dns-cloudxns` and `certbot-dns-google-domains` were removed without a replacement because the services are gone, see [Upgrade notes](Upgrade-notes#data-and-operations).
- The nginx config has many changes and improvements. Do not copy custom or advanced nginx config from guides on the internet: NPMpro already sets most of it, and a duplicate directive fails the config check.
- Many forms behave differently, and some switches do not exist, see [Host options](Host-options) and [Migrating from Nginx Proxy Manager](Migrating-from-Nginx-Proxy-Manager).
