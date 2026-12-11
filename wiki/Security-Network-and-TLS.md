# Security: Network and TLS

Part of [Security](Security).

## Headers from clients

NPMpro decides which forwarding and identity headers an upstream (proxy, gRPC, PHP) and a forward authentication provider get: a client cannot hand them its own.

- **Rewritten on every request:** `X-Forwarded-For` and `X-Real-IP` (the client address, after Trusted proxy IPs and PROXY protocol), `X-Forwarded-Proto` (`http` or `https`; from a trusted proxy its own value, see [Configuration](Configuration)) and `X-Forwarded-Host` (the host name, with the port when it is not the default). PHP and custom nginx configs that read these headers see the same values. Always on. A `set_real_ip_from` of your own inside a location of a custom config then reads NPMpro's `X-Forwarded-For`, not the proxy's: put trusted proxies in Trusted proxy IPs (Settings, Network) instead.
- **Removed:** the client's copies of
  - the other forwarding headers: `Forwarded`, `X-Forwarded`, `Forwarded-For`, `X-Forwarded-Port`, `X-Forwarded-Prefix`, `X-Forwarded-Server`, `X-Forwarded-Ssl`, `X-Forwarded-Scheme`, `X-Forwarded-Protocol`, `X-Forwarded-Uri`, `X-Forwarded-Path`, `X-Forwarded-Method`;
  - headers with the same meaning: `Proxy`, `X-Original-*`, `X-Rewrite-URL`, `CloudFront-Forwarded-Proto`, `Scheme`, `Https-From-Lb`, `Front-End-Https`;
  - Cloudflare's address headers `CF-Connecting-IP`, `CF-Connecting-IPv6` and `CF-Pseudo-IPv4`;
  - client address headers that common libraries read: `X-Client-IP`, `Client-IP`, `X-Cluster-Client-IP`, `True-Client-IP`, `Fastly-Client-IP`, `Fly-Client-IP`, `X-Appengine-User-IP`, `X-Azure-ClientIP`, `DO-Connecting-IP`, `X-Envoy-External-Address`, `X-ProxyUser-IP`, `X-Appengine-Remote-Addr`, `CloudFront-Viewer-Address`, `X-Vercel-Forwarded-For`, `X-Fah-Client-IP`, `X-Nf-Client-Connection-Ip`, `X-Sucuri-ClientIP`, `Incap-Client-IP`;
  - forward authentication identity headers: `Remote-*`, `X-Auth-Request-*`, `X-Anubis-*`, `GAP-Auth`, `X-User`, `X-Email`, `X-Groups`, `X-Username`, `X-Preferred-Username`, `X-Access-Token`, `X-User-Email`, `X-Department`, `X-Organization`, and authentik's `X-authentik-username`, `X-authentik-groups`, `X-authentik-entitlements`, `X-authentik-email`, `X-authentik-name`, `X-authentik-uid`, `X-authentik-jwt`, `X-authentik-meta-*` and `X-App-User`.

  A name with `*` covers every header that starts with it.
- **Passed:** every other header, among them `X-authentik-CSRF` (the authentik interface needs it), `CF-IPCountry`, `CF-Ray`, `CF-Visitor`, `Authorization` and cookies.
- With forward authentication, the provider's own headers still reach the upstream: NPMpro sets them after it removed the client's.
- `CLEAR_CLIENT_HEADERS=false` (read at start, recreate the container after a change) lets the removed headers through again, for a setup that sends them through NPMpro on purpose, for example an auth proxy in front of NPMpro that passes `Remote-User`. The four rewritten headers stay rewritten.

## Encrypted Client Hello (ECH)

- NPMpro supports generating and automatically rotating Encrypted Client Hello (ECH) keys. To enable and configure ECH, you need to set up a cron script that triggers the key generation and updates your DNS records.
- When the container starts, it automatically creates an empty file at `/opt/npmpro/tls/ech/cron.sh`. You need to fill this file with a script to handle your ECH keys.
- If this file is not empty, NPMpro will automatically execute it regularly, enable ECH in the nginx configuration, and reload nginx after execution.
- Inside your `cron.sh`, use the built-in `ech.sh` command to generate your keys. The syntax is: `ech.sh <public-name> <identifier> [max-name-length (default 64)]`.
- This command generates the keys in `/opt/npmpro/tls/ech/` (saving the current and previous keys) and outputs the Base64-encoded ECH config list to standard output, which you can capture to update your DNS records.
- Because ECH requires advertising your public key via an HTTPS DNS record, your `cron.sh` must push the newly generated config to your DNS provider. 
- There is an example cron.sh script for Cloudflare in the repository: [`ech-cron-cloudflare-example.sh`](https://github.com/TheBlackBush/NPMpro/blob/develop/ech-cron-cloudflare-example.sh). You can adapt this script, add your API tokens, define your zones/records, and place its contents into `/opt/npmpro/tls/ech/cron.sh`.
- By default, the container will run your `cron.sh` script and reload nginx on container start and then every hour after container start. You can change this interval with ECH key rotation interval in Settings, Certificates & TLS (or `ECH_ROTATION_INTERVAL`).
- It is recommended to use your servers hostname/PTR record as public name, make sure a (dead) host with a valid cert for your public name exists. The "identifier" is only used as part of the filename.
- It is recommended to only use one ECH key shared for all your hosts. If you configure multiple ECH keys then only the one with the alphabetically first "identifier" will be used in the retry_configs response.
- Do not set HTTPS records for FQDNs which use a CNAME record, but set them for the CNAME target, as only the HTTPS record of the CNAME target will be used by chromium.
- Deleting/clearing the cron.sh will disable ECH, but you still need to remove ECH from the HTTPS records yourself

## ACME servers

An ACME directory URL entered in Settings must be `https://` and may not point at this host, link-local addresses (cloud metadata), multicast or reserved ranges; private LAN addresses are allowed, so a CA such as step-ca on your network works. The backend checks it on every read it makes of that directory (a Connect, the profile list, a registration), and the start does not read it: the start's profile check reads only an `ACME_SERVER` variable or the default CA. An `ACME_SERVER` variable is trusted as it is. Certbot's own connections to the CA are not checked; only administrators can choose a CA. Replace account (a button next to Change on the ACME account card) can deactivate the old account at the CA; after that it can no longer revoke, and NPMpro revokes with each certificate's own key. Replace account needs a signed-in administrator (API tokens are refused). Administrators add other CAs under Other CAs; anyone who may manage certificates chooses among the CAs set up, and the API refuses a certificate request or a re-issue at any other CA, for administrators too.

## Notes on Cloudflare
- Using cloudflare proxy/tunnel before NPMpro (so between the users and NPMpro `users <=> cloudflare <=> NPMpro`) is strongly discouraged
- Why?
  - cloudflare acts like a "man in the middle" (if you want you can also call it a "wanted man-in-the-middle attack"), this means all traffic going from your users to you/from you to your users will be decrypted by cloudflare before being encrypted again and being forwarded to you/your users, if you want this is your decision (security, privacy, etc.)
  - many optimizations done by NPMpro will because of this only be used between cloudflare and NPMpro, so your users won't notice them
  - cloudflare overrides many things done/configured by NPMpro (like headers (including HSTS), HTTP/3 (QUIC), TLS settings and more), so you might need to configure them again in Cloudflare, but this is not always possible
  - cloudflare has a limit of 100MB per connection, so uploading/downloading big files may cause problems, if no chunking is used
  - because all data does not take direct way between your users and you, the connection time will increase
  - cloudflare only forwards/protects http(s) traffic on port 80/443 to you, services running on other ports/different protocols are not forwarded/protected (STUN/TURN/SSH)
  - cloudflare can't protect you if the attacker knows your real ip, as cloudflare only rewrites your dns entries to itself and then acts as a reverse proxy, direct ip connectings to you are not protected (use a firewall like ufw, make sure to allow 80/tcp and 443/tcp+udp for NPMpro, if possible don't open SSH and NPMpro GUI to the internet, but secure them behind a VPN like Wireguard)
  - if you need a WAF => use [crowdsec](CrowdSec)
  - if you want to use the "I'm under attack mode" to protect you from (ai) web scrapes => use [anubis](Forward-Authentication#anubis)
- What are reason for cloudflare?
  - The points above don't matter you (enough) and:
    - you depend on a not mentioned and unreplaceable feature of cloudflare
    - or you are under (a) DDoS-attack(s), which you can't handle yourself and the attacker does not know your real ip/does not use it to attack you, but instead your domain: you could use cloudflare as dns nameserver for your domain with the proxy disabled and only enable it if you are under an attack (only work if the attacker did not cache your real ip)
    - or you want to hide your IP and only expose http(s) services, but then: don't use NPMpro at all, install cloudflared and use cloudflare tunnels and point it directly to your upstreams, this way you can still manage everything in a GUI and you don't even need to expose any ports
- If you still want to use cloudflare proxy make sure to set `your domain => SSL/TLS => SSL/TLS encryption => Current encryption mode => Configure` to "Full (strict)"
- With Trust Cloudflare on, Cloudflare's `X-Forwarded-Proto` counts: with Flexible SSL the visitor's https reaches the upstream as https and Force HTTPS stops looping, but the link from Cloudflare to NPMpro is still plain http; prefer Full (strict).
- If you use cloudflare proxy and your local dns server resolves your domains directly to NPMpro (split dns/dns rewrites), make sure it also overrides or blocks (empty answer) their HTTPS (type 65) records, otherwise browsers may use the ECH config of cloudflare (public name `cloudflare-ech.com`) and the connection to NPMpro will fail, since NPMpro does not have the ECH keys of cloudflare
- Just using cloudflare as a dns nameserver provider for your domain is fine
- If you use cloudflare to forward mails to your inbox, note that cloudflare also acts as man-in-the-middle in this case
