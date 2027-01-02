# Security

What NPMpro protects by itself, what you can turn on, and how to check that an image is the one the project built. Start with the table of pages below, then the hardening table.

| I want to... | Page |
|---|---|
| Know which headers a client cannot send, set up Encrypted Client Hello, choose an ACME server or decide about Cloudflare | [Security: Network and TLS](Security-Network-and-TLS) |
| Allow or block visitors by country | [Security: Geoblocking](Security-Geoblocking) |
| Read the risks of outbound connections, mail, webhooks and password reset | [Security: Feature notes](Security-Feature-notes) |
| Ban attackers, run a firewall for web applications, detect bots | [CrowdSec](CrowdSec) |
| Keep stored secrets safe | [Instance key](Instance-key) |

Security notes about a feature live in [Security: Feature notes](Security-Feature-notes). The feature's own page says how to use it.

## Hardening in NPMpro

| Protection | Where |
|---|---|
| TLS: patched nginx built with aws-lc, fixed cipher and curve order, certificate compression, optional Encrypted Client Hello | [Encrypted Client Hello (ECH)](Security-Network-and-TLS#encrypted-client-hello-ech) |
| Security headers always sent, headers that reveal the software removed (based on the OWASP secure headers project) | always on |
| Forwarding and identity headers from clients rewritten or removed before they reach an upstream | [Headers from clients](Security-Network-and-TLS#headers-from-clients) |
| Several access lists per host and per location | [Access lists](Usage-Hosts#access-lists) |
| Country rules in access lists | [Geoblocking](Security-Geoblocking) |
| Web UI over https only, with a strict CSP, an httpOnly cookie instead of local storage and rate limits | always on |
| No log files on disk until you turn on Write log files | [Settings table](Configuration-Settings-table) |
| Requests per client IP, per host and per location | [Rate limiting](Rate-limiting) |
| Bans, AppSec (a web application firewall) and bot detection | [CrowdSec](CrowdSec) |
| Sign-in in front of your services | [Forward authentication](Forward-Authentication) |
| API tokens stored only as a SHA-256 hash, each permission capped at the owner's, failed attempts rate limited | [API tokens and MCP](API-tokens-and-MCP) |
| The API reference is a page of the web UI under its CSP; a token you paste for Try it stays in the page's memory | [API reference](API-tokens-and-MCP#api-reference) |
| HTTP/3 over 443/udp | [Installation](Installation) |

More facts:

- Users who are not administrators cannot set raw nginx config, a `$` or `unix:` forward target, a `$` in a redirect target, files outside `/var/www` or a regular expression (a name starting with `~`) as a domain name. Values an administrator stored stay.
- A sign-in for an unknown or passwordless account takes as long as a wrong password, so the answer time does not tell which email addresses or usernames exist.
- If you turned on HSTS for a domain, add the domain to the [HSTS preload list](https://hstspreload.org).

Behind another proxy, load balancer or tunnel, set Trusted proxy IPs (Settings, Network) before you turn on a rate limit or country rules. Without it every visitor has the proxy's address, one limit hits all of them and country rules see a private address.

## Verify an image and its package list (SBOM)

Every published image (`ghcr.io/theblackbush/npmpro` and `blackbush/npmpro`, every tag) is signed by the GitHub workflow that built it, without a key (Sigstore). Check a signature:

```sh
cosign verify ghcr.io/theblackbush/npmpro:latest \
  --certificate-identity-regexp '^https://github.com/TheBlackBush/NPMpro/\.github/workflows/build\.yml@refs/(heads/develop|tags/v.+)$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

The check accepts only images built by the project's build workflow from `develop` or a release tag.

Every image also carries a list of its packages (an SBOM, in SPDX format) and its build provenance. Show the list:

```sh
docker buildx imagetools inspect ghcr.io/theblackbush/npmpro:latest --format '{{ json .SBOM }}'
```

Scanners such as Trivy, Grype or Docker Scout read the list from the registry.
