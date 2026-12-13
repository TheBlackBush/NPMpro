# Forward authentication: Providers

Part of [Forward-Authentication](Forward-Authentication).

## Anubis

[Anubis](https://github.com/TecharoHQ/anubis) is not a login: it checks that the visitor is a real browser (a proof-of-work challenge) and keeps AI scrapers and bots away.

**Container:** `compose.yaml` has a commented `anubis` service:

```yaml
  anubis:
    container_name: npmpro-anubis
    restart: unless-stopped
    image: ghcr.io/techarohq/anubis:latest
    pull_policy: always
    network_mode: bridge
    ports:
      - "127.0.0.1:8923:8923"
    environment:
      - "TZ=Europe/Berlin" # your time zone
      - "TARGET= " # important: this needs to be and stay one single space
      - "POLICY_FNAME=/etc/botPolicies.yaml" # required so the status codes can be changed
    volumes:
      - "/opt/anubis.yaml:/etc/botPolicies.yaml:ro"
```

Steps:

1. Download the default bot policy file of your Anubis version to `/opt/anubis.yaml` **before** you start the container (otherwise Docker creates a folder with that name): `https://raw.githubusercontent.com/TecharoHQ/anubis/refs/tags/<version>/data/botPolicies.yaml`.
2. In that file set the status codes to 401 and 403:
   ```yaml
   status_codes:
     CHALLENGE: 401
     DENY: 403
   ```
3. Uncomment the service (keep `TARGET` as one single space) and start it: `docker compose up -d anubis`.
4. In NPMpro set **Anubis upstream** in Settings, Forward authentication to `http://127.0.0.1:8923` (or set `AUTH_REQUEST_ANUBIS_UPSTREAM`).
5. In the proxy host choose **Auth Request** `anubis` and save.

**What NPMpro does:** it forwards `/.within.website/` of the protected host to Anubis and checks every request with `/.within.website/x/cmd/anubis/api/check`. When Anubis answers 401 or 403, the visitor gets the Anubis page at the same address (with status 200); after the challenge is solved, the page loads normally.

**What the visitor sees:** a short "checking your browser" page on the first visit, then your service.

**Custom images:** to replace the "allow", "checking" and "blocked" images, put your images as `happy.webp`, `pensive.webp` and `reject.webp` into `/opt/npmpro/public/anubis` and turn on **Custom Anubis images** in Settings, Forward authentication. It is on by default when all three files exist and are not empty; `AUTH_REQUEST_ANUBIS_USE_CUSTOM_IMAGES` sets it.

**Common mistakes:**

- The status codes are not changed in the policy file: then the challenge answers with a success code and nobody is checked.
- `TARGET` is empty or has another value: in this setup Anubis must not forward requests itself, NPMpro does that.
- `POLICY_FNAME` or the volume is missing, so Anubis uses its built-in policy with the default status codes.

## Tinyauth

[Tinyauth](https://tinyauth.app) is a small login service with local users, OAuth providers (Google, GitHub, any OIDC) and optional TOTP.

**Container:** run Tinyauth as described in its documentation and publish its port on the host, for example `127.0.0.1:3000:3000`. Tinyauth needs a domain of its own for its login page, for example `auth.example.com`, set as its app URL in the Tinyauth configuration. The protected hosts should be subdomains of the same parent domain (`app.example.com`), because the login cookie is set for that domain.

Steps:

1. Create a proxy host for the Tinyauth domain (`auth.example.com`, scheme `http`, `127.0.0.1`, port `3000`) with a certificate. Do not set an Auth Request on it.
2. Set **Tinyauth upstream** in Settings, Forward authentication to `http://127.0.0.1:3000` (or `AUTH_REQUEST_TINYAUTH_UPSTREAM`).
3. In the proxy host of the service choose **Auth Request** `tinyauth` and save.

**What NPMpro does:** for each request it calls `<upstream>/api/auth/nginx` (inside the internal path `/tinyauth` of the protected host), with the `X-Forwarded-Proto`, `X-Forwarded-Host` and `X-Forwarded-URI` headers of the original request. On 401 or 403 it redirects the visitor to the address that Tinyauth returns in its `x-tinyauth-location` header. After the login, it passes `Remote-User`, `Remote-Email`, `Remote-Name`, `Remote-Groups`, `Remote-Sub` and `Authorization` from Tinyauth to your service. The same headers reach gRPC upstreams.

**What the visitor sees:** a redirect to the Tinyauth login page, then back to the service.

**Common mistakes:**

- The app URL of Tinyauth does not match the domain of its proxy host, or the protected host is not under the same parent domain: the login loops or the cookie is not sent.
- Your service uses its own HTTP basic auth: the `Authorization` header sent to the service is replaced by the one from Tinyauth.
- Tinyauth and VoidAuth both default to port 3000; when you run both, publish one of them on another port.

## oauth2-proxy

[oauth2-proxy](https://oauth2-proxy.github.io/oauth2-proxy/) logs visitors in with an OAuth2/OIDC provider (Google, GitHub, Keycloak, authentik, any OIDC issuer).

**Container:** run oauth2-proxy as described in its documentation, configured for your identity provider, and publish its port on the host, for example `127.0.0.1:4180:4180`. For this setup it typically needs:

- `--reverse-proxy=true`, so it uses the forwarded headers from NPMpro;
- `--set-xauthrequest=true`, so it returns the user and email headers (and `--pass-access-token=true` if your service needs the access token);
- `--whitelist-domain` set to your domain (for example `.example.com`), always: NPMpro sends the address to return to after the sign-in as a full URL (`rd=https://...`), and oauth2-proxy only redirects to domains on this list;
- `--cookie-domain` set to your domain when it protects several hosts;
- as redirect URL, `https://<protected host>/oauth2/callback`, registered at your identity provider for every protected host.

oauth2-proxy does not need a proxy host of its own: NPMpro serves its pages on each protected host.

Steps:

1. Set **OAuth2 Proxy upstream** in Settings, Forward authentication to `http://127.0.0.1:4180` (or `AUTH_REQUEST_OAUTH2PROXY_UPSTREAM`).
2. In the proxy host of the service choose **Auth Request** `oauth2proxy` and save.

**What NPMpro does:** it forwards `/oauth2/` of the protected host to oauth2-proxy (the sign-in page and the callback), and checks every request with `/oauth2/auth`. On 401 it redirects to `/oauth2/sign_in?rd=<the original address>`. It passes `X-User` and `X-Email` (from `X-Auth-Request-User` and `X-Auth-Request-Email`) and `X-Access-Token` to your service and forwards the session cookie that oauth2-proxy sets, also when it is split into several cookies. The same headers reach gRPC upstreams.

**What the visitor sees:** the oauth2-proxy sign-in page (or directly your identity provider), then the service.

**Common mistakes:**

- The callback URL of a protected host is not registered at the identity provider: the provider shows a redirect URI error.
- `--reverse-proxy` is missing: oauth2-proxy builds wrong redirect addresses.
- `--whitelist-domain` is missing or does not cover the protected host: after the sign-in, oauth2-proxy refuses the return address and the visitor does not get back to the page they opened.
- The service itself uses paths below `/oauth2/`: they are taken by oauth2-proxy on a protected host.

## VoidAuth

[VoidAuth](https://voidauth.app) is a self-hosted identity provider with forward authentication (proxy auth) and OIDC.

**Container:** run VoidAuth as described in its documentation and publish its port on the host, for example `127.0.0.1:3000:3000` (choose another host port if Tinyauth already uses 3000). VoidAuth needs a domain of its own, for example `auth.example.com`, set as its app URL. In the VoidAuth admin pages, add the protected domains to its proxy auth settings.

Steps:

1. Create a proxy host for the VoidAuth domain (`auth.example.com`, scheme `http`, `127.0.0.1`, its port) with a certificate. Do not set an Auth Request on it.
2. Set **VoidAuth upstream** in Settings, Forward authentication to `http://127.0.0.1:3000` (or your port; `AUTH_REQUEST_VOIDAUTH_UPSTREAM`).
3. In the proxy host of the service choose **Auth Request** `voidauth` and save.

**What NPMpro does:** it checks every request with `<upstream>/api/authz/auth-request` (the internal path `/api/authz/auth-request` of the protected host), with `X-Original-URL` and `X-Forwarded-URI` set to the original request. On 401 it redirects the visitor to the address that VoidAuth returns in its `Location` header. A 403 is shown as 403, any other answer that is not 2xx ends in an error (500). After the login, it passes `Remote-User`, `Remote-Groups`, `Remote-Name` and `Remote-Email` to your service. The same headers reach gRPC upstreams.

**What the visitor sees:** the VoidAuth login page, then the service.

**Common mistakes:**

- The protected domain is not added to the proxy auth settings of VoidAuth: access is denied after the login.
- The app URL of VoidAuth does not match the domain of its proxy host.

## Authelia

[Authelia](https://www.authelia.com) is an authentication server with users, two-factor authentication and access rules per domain. The `authelia (modern)` choice uses its AuthRequest endpoint (`/api/authz/auth-request`), which current Authelia versions provide by default.

**Container:** run Authelia as described in its documentation and publish its port on the host, for example `127.0.0.1:9091:9091`. Authelia needs a domain of its own for its portal, for example `auth.example.com`. In its configuration:

- under `session.cookies`, set `domain` to your parent domain (`example.com`) and `authelia_url` to `https://auth.example.com`;
- under `access_control`, add rules for the protected domains (with `default_policy: deny`, a domain without a rule is denied).

Steps:

1. Create a proxy host for the Authelia domain (`auth.example.com`, scheme `http`, `127.0.0.1`, port `9091`) with a certificate. Do not set an Auth Request on it.
2. Set **Authelia upstream** in Settings, Forward authentication to `http://127.0.0.1:9091` (or `AUTH_REQUEST_AUTHELIA_UPSTREAM`).
3. In the proxy host of the service choose **Auth Request** `authelia (modern)` and save.

**What NPMpro does:** it checks every request with `<upstream>/api/authz/auth-request` (the internal path `/internal/authelia/authz` of the protected host), with `X-Original-Method` and `X-Original-URL` set to the original request. On 401 it redirects the visitor to the address that Authelia returns in its `Location` header (the portal, with the way back). After the login, it passes `Remote-User`, `Remote-Groups`, `Remote-Email` and `Remote-Name` to your service. The same headers reach gRPC upstreams.

**What the visitor sees:** the Authelia portal (login and, if required, the second factor), then the service.

**Common mistakes:**

- The protected host is not under the cookie `domain` of Authelia: the login works, but the visitor is sent back to the portal again.
- No `access_control` rule matches the protected domain: Authelia denies the request (403) after the login.
- The upstream contains a path such as `/api/authz/auth-request`: it is refused, NPMpro adds the path itself.

## authentik

[authentik](https://goauthentik.io) is an identity provider with users, flows, two-factor authentication and proxy providers. NPMpro talks to the **embedded outpost** of the authentik server; other outposts are currently not supported.

**Container:** run authentik as described in its documentation and publish its https port on the host, for example `127.0.0.1:9443:9443`. In authentik:

1. Create a **Proxy Provider** in the mode **Forward auth (single application)**, with the address of the protected host as **External host** (`https://app.example.com`).
2. Create an **Application** that uses this provider.
3. Add the application to the **authentik Embedded Outpost** (Applications, Outposts).

To reach the authentik web interface and its login flows, create a proxy host for it as well, for example `auth.example.com` with scheme `https`, `127.0.0.1`, port `9443`, without an Auth Request.

Steps in NPMpro:

1. Set **Authentik upstream** in Settings, Forward authentication to `https://127.0.0.1:9443` (or `AUTH_REQUEST_AUTHENTIK_UPSTREAM`). NPMpro does not check the certificate of this upstream, so the self-signed certificate of authentik works.
2. In the proxy host of the service choose **Auth Request** `authentik`, or `authentik-send-basic-auth` (see below), and save.

**What NPMpro does:** it forwards `/outpost.goauthentik.io` of the protected host to the outpost and checks every request with `/outpost.goauthentik.io/auth/nginx`, with `X-Original-URL` set to the original request. On 401 it redirects to `/outpost.goauthentik.io/start?rd=<the original address>`, which starts the authentik login. After the login, it passes `X-authentik-username`, `X-authentik-groups`, `X-authentik-entitlements`, `X-authentik-email`, `X-authentik-name` and `X-authentik-uid` to your service and forwards the session cookie of the outpost. The same headers reach gRPC upstreams.

`authentik-send-basic-auth` does the same and also passes the `Authorization` header from authentik to your service (gRPC upstreams included). Use it with the **Send HTTP-Basic Authentication** option of the proxy provider, for services that expect HTTP basic auth.

**What the visitor sees:** the authentik login flow, then the service.

**Common mistakes:**

- The application is not added to the embedded outpost, or the External host does not match the protected host exactly (scheme and domain): authentik answers with an error instead of the login.
- The upstream points to an outpost container instead of the authentik server: only the embedded outpost is supported.
- The provider is in the mode Proxy or Forward auth (domain level) instead of Forward auth (single application).
