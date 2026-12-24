# NPMpro wiki

NPMpro is a reverse proxy with a web UI: you add your domains, point them at your services and get HTTPS certificates, without writing nginx configs. It is a hardened fork of nginx-proxy-manager and ships as one Docker image.

This wiki is the documentation. The [README](https://github.com/TheBlackBush/NPMpro#readme) is only a short introduction.

## Getting started

- [Quick setup](Quick-setup): from nothing to a proxy host with HTTPS
- [Installation](Installation): requirements, the compose file, the first start
- [Installation on Unraid](Installation-on-Unraid): the Unraid template, its fields, bridge or br0, secrets from files, updates
- [Usage](Usage): hosts, certificates, access lists, streams, settings, users
  - Sub pages: [Hosts](Usage-Hosts), [Certificates](Usage-Certificates), [Settings and users](Usage-Settings-and-users)
- [Features](Features): what NPMpro offers, grouped by topic

## Configuration

- [Configuration](Configuration): every setting and environment variable
  - Sub pages: [Settings table](Configuration-Settings-table), [Secrets from files](Configuration-Secrets-from-files), [Instance key](Instance-key)

## Security and access

- [Security](Security): hardening, ECH, geoblocking and notes on Cloudflare
  - Sub pages: [Network and TLS](Security-Network-and-TLS), [Geoblocking](Security-Geoblocking), [Feature notes](Security-Feature-notes)
- [CrowdSec](CrowdSec): blocking attackers with CrowdSec and AppSec, step by step
  - Sub pages: [Install](CrowdSec-Install), [Settings](CrowdSec-Settings), [Log format](CrowdSec-Log-format), [TLS handshake log](CrowdSec-TLS-handshake-log), [Protection](CrowdSec-Protection), [Bot detection](CrowdSec-Bot-detection), [Troubleshooting](CrowdSec-Troubleshooting)
- [Authentication](Authentication): signing in to the web UI, two-factor authentication and OIDC
- [API tokens and MCP](API-tokens-and-MCP): tokens for scripts and AI clients
  - Sub pages: [MCP server](MCP-server)
- [Forward authentication](Forward-Authentication): a login or bot check in front of your services with Anubis, Tinyauth, oauth2-proxy, VoidAuth, Authelia or authentik
  - Sub pages: [Providers](Forward-Authentication-Providers)
- [Privacy](Privacy): hints for your privacy policy and the connections the container makes

## Hosts and traffic

- [Host options](Host-options): notes on the options of hosts and streams
- [Rate limiting](Rate-limiting): request limits per client address for hosts, and connection limits for streams
- [Landing pages](Landing-pages): the pages visitors see on errors, maintenance and bans
- [Load balancing](Load-balancing): several upstream servers behind one host
- [PHP](PHP): serving PHP with an external or the built-in php-fpm
- [Monitoring](Monitoring): traffic statistics, GeoIP, active CrowdSec bans and the GoAccess report
  - Sub pages: [Live log](Monitoring-Live-log), [Live log API](Monitoring-Live-log-API)
- [Notifications](Notifications): mail alerts, account mails and webhooks
  - Sub pages: [Mail](Notifications-Mail), [Webhooks](Notifications-Webhooks), [Webhook delivery](Notifications-Webhook-delivery)

## DNS

- [DNS](DNS): DNS domains per credential, fetching them from the provider, the DNS challenge and dynamic DNS; the DNS resolver is in [Configuration](Configuration-Settings-table#dns-resolver)
  - Sub pages: [Credentials](DNS-Credentials), [Challenge checks](DNS-Challenge-checks), [Host check](DNS-Host-check), [Host records](DNS-Host-records), [Dynamic DNS](DNS-Dynamic-DNS)
- [DNS providers](DNS-providers): what each provider supports

## Data and operations

- [Backup and restore](Backup-and-restore): saving hosts, certificates, users and settings to a file and restoring them, and scheduled backups
  - Sub pages: [Scheduled backups](Backup-Scheduled-backups), [Restore and merge](Backup-Restore-and-merge)
- [Database](Database): the database in use and moving between SQLite, MySQL/MariaDB and PostgreSQL
- [Troubleshooting](Troubleshooting): logs, start problems, Settings and host errors, certificates, HTTP/3, client IPs, rate limits; the symptom table points to the other pages
  - Sub pages: [Instance key problems](Troubleshooting-Instance-key)

## Upgrading and migrating

- [Upgrade notes](Upgrade-notes): what changed for installs that update, and removed variables
- [Compatibility](Compatibility): what NPMpro needs to run, what it adds to Nginx Proxy Manager and what behaves differently
- [Upgrading from NPMplus](Upgrading-from-NPMplus): taking over an NPMplus data volume
- [Migrating from Nginx Proxy Manager](Migrating-from-Nginx-Proxy-Manager): moving from the original project

## Getting help

- Questions and ideas: [Discussions](https://github.com/TheBlackBush/NPMpro/discussions)
- Feature requests and reproducible bugs: [Issues](https://github.com/TheBlackBush/NPMpro/issues)

This wiki is generated from the `wiki/` folder of the repository: corrections go there, as a pull request.
