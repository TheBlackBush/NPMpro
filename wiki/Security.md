# Security

How NPMpro is hardened and the security options you can add. CrowdSec (with AppSec, bot detection and rate limit bans) has its own page: [CrowdSec](CrowdSec).

## Hardening in NPMpro

- hardened TLS by default: patched nginx built with aws-lc compiled from source, enforced cipher and curve order, certificate compression (zlib-ng and brotli), optional encrypted client hello (see [Encrypted Client Hello (ECH)](Security-Network-and-TLS#encrypted-client-hello-ech))
- security headers always sent, fingerprinting headers stripped, based on the OWASP secure headers project
- forwarding and identity headers from clients are rewritten or removed before they reach an upstream, see [Headers from clients](Security-Network-and-TLS#headers-from-clients)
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

## Bot detection and rate limiting

Bot detection is described on the CrowdSec page: [Bot detection](CrowdSec-Protection#bot-detection-optional). A host can also limit requests per client IP itself, see [Rate limiting per host](Host-options#rate-limiting); CrowdSec can ban clients that keep hitting a limit: [Rate limiting](CrowdSec-Protection#rate-limiting).

Behind another proxy, load balancer or tunnel, set Trusted proxy IPs (Settings, Network) before you turn a rate limit on. Without it every visitor has the proxy's address and one limit hits all of them. The same holds for country rules, see [Private and local addresses](Security-Geoblocking#private-and-local-addresses).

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
