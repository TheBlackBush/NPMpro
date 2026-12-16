# Compatibility

What NPMpro needs to run and how it differs from the upstream project.

## Requirements

- Supported: amd64 with x86-64-v2 or newer (check: `/lib/ld-linux-x86-64.so.2 --help`; plain x86-64 is not supported) and arm64. 32-bit and other architectures are not supported.
- NPMpro is built and tested for Docker (CI builds the image and checks that it starts healthy); Podman should work. Running it inside LXC works but is discouraged: run Docker or Podman on the host or in a VM instead.
- SQLite is the default and recommended. MySQL, MariaDB and PostgreSQL work (MySQL and PostgreSQL are tested in CI); Settings, Database moves an instance between them (see [Database](Database)).
- The web UI uses https instead of http and needs a current browser, see [Installation](Installation#requirements).

## What differs from upstream

- NPMpro does not trust Cloudflare until you turn on Trust Cloudflare (Settings, Network, or `TRUST_CLOUDFLARE=true`); read [this](Security-Network-and-TLS#cloudflare-checklist) first.
- route53 is not supported as a DNS challenge provider, and Amazon CloudFront IPs cannot be trusted automatically, even with Trust Cloudflare on.
- These certbot DNS plugins were replaced, so certificates that use one of them do not renew and must be recreated: `certbot-dns-he`, `certbot-dns-dnspod`, `certbot-dns-online`, `certbot-dns-powerdns` and `certbot-dns-do`. The same goes for `certbot-dns-dreamhost`, whose provider has a new API; `certbot-dns-cloudxns` and `certbot-dns-google-domains` were removed without a replacement because the services are gone, see [Upgrade notes](Upgrade-notes#data-and-operations).
- The nginx config has many changes and improvements. Do not copy custom or advanced nginx config from guides on the internet: NPMpro already sets most of it, and a duplicate directive fails the config check.
- Many forms behave differently, see [Host options](Host-options).
