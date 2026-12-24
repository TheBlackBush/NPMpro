# Security: Network and TLS

For administrators who want to know which headers a client cannot send, redirect http to https, set up Encrypted Client Hello, choose an ACME server or decide about Cloudflare. Part of [Security](Security).

## Headers from clients

NPMpro decides which forwarding and identity headers an upstream (proxy, gRPC, PHP) and a forward authentication provider get. A client cannot hand them its own.

- **Rewritten on every request, always on:** `X-Forwarded-For` and `X-Real-IP` (the client address, after Trusted proxy IPs and PROXY protocol), `X-Forwarded-Proto` (`http` or `https`) and `X-Forwarded-Host` (the host name, with the port when it is not the default). PHP and custom nginx configs that read these headers see the same values.
- **Removed:** the client's copies of the headers in the table below.
- **Passed:** every other header, among them `X-authentik-CSRF` (the authentik interface needs it), `CF-IPCountry`, `CF-Ray`, `CF-Visitor`, `Authorization` and cookies.
- **Forward authentication:** the provider's own headers still reach the upstream, because NPMpro sets them after it removed the client's.
- **`CLEAR_CLIENT_HEADERS=false`** lets the removed headers through again, for a setup that sends them through NPMpro on purpose, for example an auth proxy in front of NPMpro that passes `Remote-User`. Recreate the container after a change. The four rewritten headers stay rewritten.

A `set_real_ip_from` of your own inside a location of a custom config reads NPMpro's `X-Forwarded-For`, not the proxy's. Put trusted proxies in Trusted proxy IPs (Settings, Network) instead.

<details>
<summary>Names of the removed headers</summary>

A name with `*` covers every header that starts with it.

| Family | Headers |
|---|---|
| Other forwarding headers | `Forwarded`, `X-Forwarded`, `Forwarded-For`, `X-Forwarded-Port`, `X-Forwarded-Prefix`, `X-Forwarded-Server`, `X-Forwarded-Ssl`, `X-Forwarded-Scheme`, `X-Forwarded-Protocol`, `X-Forwarded-Uri`, `X-Forwarded-Path`, `X-Forwarded-Method` |
| Headers with the same meaning | `Proxy`, `X-Original-*`, `X-Rewrite-URL`, `CloudFront-Forwarded-Proto`, `Scheme`, `Https-From-Lb`, `Front-End-Https` |
| Cloudflare's address headers | `CF-Connecting-IP`, `CF-Connecting-IPv6`, `CF-Pseudo-IPv4` |
| Client address headers that common libraries read | `X-Client-IP`, `Client-IP`, `X-Cluster-Client-IP`, `True-Client-IP`, `Fastly-Client-IP`, `Fly-Client-IP`, `X-Appengine-User-IP`, `X-Azure-ClientIP`, `DO-Connecting-IP`, `X-Envoy-External-Address`, `X-ProxyUser-IP`, `X-Appengine-Remote-Addr`, `CloudFront-Viewer-Address`, `X-Vercel-Forwarded-For`, `X-Fah-Client-IP`, `X-Nf-Client-Connection-Ip`, `X-Sucuri-ClientIP`, `Incap-Client-IP` |
| Forward authentication identity headers | `Remote-*`, `X-Auth-Request-*`, `X-Anubis-*`, `GAP-Auth`, `X-User`, `X-Email`, `X-Groups`, `X-Username`, `X-Preferred-Username`, `X-Access-Token`, `X-User-Email`, `X-Department`, `X-Organization`, `X-App-User`, and authentik's `X-authentik-username`, `X-authentik-groups`, `X-authentik-entitlements`, `X-authentik-email`, `X-authentik-name`, `X-authentik-uid`, `X-authentik-jwt`, `X-authentik-meta-*` |

</details>

### X-Forwarded-Proto behind a proxy

The proxies in Trusted proxy IPs (and Cloudflare's ranges with Trust Cloudflare) are also trusted for `X-Forwarded-Proto` (`http` or `https` only). The upstream gets their value, and Force HTTPS, HSTS and redirection hosts with Scheme "keep" follow it, so a TLS-terminating proxy or tunnel in front of NPMpro does not cause a redirect loop. Other clients keep the connection's own scheme. Loopback and unix peers are not trusted: add a TLS-terminating proxy on the same host (127.0.0.1) to Trusted proxy IPs. With PROXY protocol listeners, trust the load balancer's address (the connection's peer), not the client address from the PROXY header. This is the only forwarding header whose value NPMpro takes from a trusted proxy; `X-Forwarded-For` only gives the client address.

## Redirect all HTTP to HTTPS

One switch for the whole instance: **Redirect all HTTP to HTTPS** in Settings, Network (or `REDIRECT_HTTP_TO_HTTPS=true`). It is off by default. While it is on, every plain http visit of a proxy, redirection or 404 host with a certificate gets a 301 to the same address on https, also where the host's Force HTTPS is off. The port, the path and the query of the request stay, as with Force HTTPS: a visit to `http://host:8080` goes to `https://host:8080`, so the switch helps only where visitors use the standard ports 80 and 443.

- **Force HTTPS** stays a setting of each host, and the switch does not change it. Switched off again, every host behaves as before. While the switch is on, the window of a host with a certificate and Force HTTPS off says so beside Force HTTPS.
- **HSTS** still needs Force HTTPS on the host. The switch sends no HSTS header.
- **A host without a certificate** stays on http, because https has nothing to show for it. Streams and the web UI port are not touched.
- **Certificate challenges** (`/.well-known/acme-challenge/`) still answer on http, so certificates keep renewing.
- **The default site** for unknown hosts redirects to https with or without the switch. The choice 444 still closes the connection without an answer.
- **Country rules:** a blocked visitor may get the redirect first and is refused on https.
- **`DISABLE_HTTP=true`:** nginx does not listen for http, so the switch has no effect.

**Redirect loop:** a proxy or tunnel in front of NPMpro that handles https itself and reaches NPMpro over http must be in Trusted proxy IPs (or covered by Trust Cloudflare) and send `X-Forwarded-Proto: https`. Otherwise NPMpro sees an http visit every time and redirects it again. Trust the proxy first, then turn the switch on. See [X-Forwarded-Proto behind a proxy](#x-forwarded-proto-behind-a-proxy).

## Encrypted Client Hello (ECH)

ECH hides the host name of a connection from the network. NPMpro generates and rotates the ECH keys, and your own script publishes them in DNS.

1. Start the container. It creates an empty `/opt/npmpro/tls/ech/cron.sh`; put your script in that file.
2. In the script, run the built-in `ech.sh <public-name> <identifier> [max-name-length (default 64)]`. It writes a new key to `/opt/npmpro/tls/ech/` and prints the Base64 ECH config list. When your script ends, NPMpro turns the new key on and keeps the one before it. If the script makes no new key, the keys stay as they are. The same goes for the keys of an identifier you removed from the script; they do no harm.
3. Let the script push that config list to your DNS provider, as the `ech` value of the HTTPS record of your host names. [`ech-cron-cloudflare-example.sh`](https://github.com/TheBlackBush/NPMpro/blob/main/ech-cron-cloudflare-example.sh) does it for Cloudflare: add your API token, zones and records.
4. Wait for the next run. While the file is not empty, NPMpro runs it at the start and then every hour, turns on ECH in the nginx config and reloads nginx (each reload ends long connections after the [worker shutdown timeout](Configuration#reloads-and-long-connections)). Change the interval with ECH key rotation interval in Settings, Certificates & TLS (or `ECH_ROTATION_INTERVAL`, 1 to 24 hours). Then check that the HTTPS record of your host names carries the config.

Good to know:

- Use your server's host name or PTR record as the public name, and make sure a (dead) host with a valid certificate for that name exists. The identifier is only part of the file name.
- Use one ECH key for all hosts. With several keys only the one with the alphabetically first identifier is sent in the `retry_configs` answer.
- Do not set HTTPS records on a name that has a CNAME record. Set them on the CNAME target: Chromium uses only the target's record.
- Clearing `cron.sh` turns ECH off, but you must remove the ECH value from your HTTPS records yourself.

## ACME servers

An ACME directory URL entered in Settings follows these rules:

- It must be `https://`.
- It may not point at this host, at link-local addresses (cloud metadata), or at multicast or reserved ranges. Private LAN addresses are allowed, so a CA such as step-ca on your network works. An `ACME_SERVER` variable is trusted as it is. Certbot's own connections to the CA are not checked, which is why only administrators can add a CA.
- Only administrators add other CAs, under Other CAs. Anyone who may manage certificates chooses among the CAs that are set up, and the API refuses a certificate request or a re-issue at any other CA, for administrators too.
- **Replace account** (a button next to Change on the ACME account card) can deactivate the old account at the CA. That account can then no longer revoke; NPMpro revokes with each certificate's own key.
- Replace account needs a signed-in administrator. API tokens are refused.

## Upstream certificates

NPMpro does not verify the certificate of an HTTPS upstream, so a self-signed certificate works and a forged one is not noticed. Keep HTTPS upstreams on a network you trust. This applies to every proxy host, including each server of a [load balanced](Load-balancing#requests-and-retries) host, to a stream with TLS to the upstream, and to a forward authentication provider reached over `https`.

## Cloudflare checklist

Putting the Cloudflare proxy or a Cloudflare tunnel in front of NPMpro (`users <=> Cloudflare <=> NPMpro`) is strongly discouraged. Read the checklist before you turn on Trust Cloudflare (Settings, Network, or `TRUST_CLOUDFLARE=true`).

### Use DNS only (grey cloud)

- Set the DNS records of your domain to DNS only. Using Cloudflare only as the name server of your domain is fine.
- Under an attack you cannot handle, you can switch the proxy on for the time of the attack. It helps only if the attacker does not know your real IP.
- If you only want to hide your IP and publish http(s) services, use `cloudflared` tunnels that point directly at your upstreams instead of NPMpro.
- For a web application firewall use [CrowdSec](CrowdSec). To keep scrapers away use [Anubis](Forward-Authentication-Providers#anubis).

### If you keep the proxy

1. In Cloudflare, open your domain, SSL/TLS, SSL/TLS encryption, Current encryption mode, Configure, and choose **Full (strict)**.
2. Turn on Trust Cloudflare. Cloudflare's `X-Forwarded-Proto` then counts: with Flexible SSL the visitor's https reaches the upstream as https and Force HTTPS stops looping, but the link from Cloudflare to NPMpro is still plain http. Prefer Full (strict). With a tunnel, add the address of `cloudflared` to Trusted proxy IPs instead: its connections do not come from Cloudflare's ranges.
3. If your local DNS server answers your domains directly with the address of NPMpro (split DNS, DNS rewrites), make it override or block (empty answer) their HTTPS records (type 65) too. Otherwise browsers may use the ECH config of Cloudflare (public name `cloudflare-ech.com`), and the connection to NPMpro fails because NPMpro does not have Cloudflare's ECH keys.

### Why it is discouraged

- Cloudflare decrypts all traffic between your users and you, and encrypts it again before it forwards it.
- Cloudflare overrides much of what NPMpro does: headers (including HSTS), HTTP/3, TLS settings and more. Many NPMpro optimizations apply only between Cloudflare and NPMpro, so your users do not see them. Setting them again in Cloudflare is not always possible.
- A connection is limited to 100 MB, so large uploads and downloads can fail unless they are chunked.
- The extra hop makes connections slower.
- Cloudflare forwards and protects only http(s) on ports 80 and 443. Other services (STUN/TURN, SSH) are not protected.
- An attacker who knows your real IP bypasses Cloudflare. Use a firewall that allows 80/tcp and 443/tcp+udp, and keep SSH and the NPMpro UI port behind a VPN such as WireGuard.
