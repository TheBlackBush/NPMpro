# Forward authentication: Providers

Read this page to choose a forward authentication provider and run it next to NPMpro. Part of [Forward authentication](Forward-Authentication).

## Which provider

| Provider | What it is | Own domain | Default port | Variable |
|---|---|---|---|---|
| [Anubis](#anubis) | Bot check (proof of work), no login | No | 8923 | `AUTH_REQUEST_ANUBIS_UPSTREAM` |
| [Tinyauth](#tinyauth) | Small login service with local users, OAuth and TOTP | Yes | 3000 | `AUTH_REQUEST_TINYAUTH_UPSTREAM` |
| [oauth2-proxy](#oauth2-proxy) | Sign-in through an OAuth2 or OIDC provider | No | 4180 | `AUTH_REQUEST_OAUTH2PROXY_UPSTREAM` |
| [VoidAuth](#voidauth) | Identity provider with proxy auth and OIDC | Yes | 3000 | `AUTH_REQUEST_VOIDAUTH_UPSTREAM` |
| [Authelia](#authelia) | Authentication server with two-factor and access rules | Yes | 9091 | `AUTH_REQUEST_AUTHELIA_UPSTREAM` |
| [authentik](#authentik) | Identity provider with flows and proxy providers | Yes | 9443 (https) | `AUTH_REQUEST_AUTHENTIK_UPSTREAM` |

Tinyauth and VoidAuth both default to port 3000: when you run both, publish one of them on another port. For every provider, publish the port on the host, for example `127.0.0.1:3000:3000`, and use `http://127.0.0.1:<published port>` as the upstream (`https://` for authentik; see [Forward authentication](Forward-Authentication#1-the-default-upstream-settings-forward-authentication)). After the login, NPMpro passes the identity headers named below to your service, gRPC upstreams included.

## Providers that need their own domain

Tinyauth, VoidAuth, Authelia and authentik show their login page on a domain of their own, for example `auth.example.com`. Then:

1. Create a proxy host for the provider's domain (`auth.example.com`, scheme `http`, `127.0.0.1`, the provider's port; authentik uses `https`) with a certificate. Do not set an Auth Request on it.
2. Set the provider's upstream in Settings, Forward authentication (or its variable).
3. In the proxy host of the service choose the provider in **Auth Request** and save.

The address you set for the provider (Tinyauth and VoidAuth call it the app URL, Authelia `authelia_url`) must match the domain of its proxy host, or the login loops or the cookie is not sent. Tinyauth and Authelia set the login cookie for the parent domain, so the protected hosts must be subdomains of it (`app.example.com`).

## Anubis

[Anubis](https://github.com/TecharoHQ/anubis) checks that the visitor is a real browser (a proof-of-work challenge) and keeps AI scrapers and bots away. The visitor sees a short "checking your browser" page on the first visit. Anubis needs no domain of its own: NPMpro serves its pages on each protected host.

`compose.yaml` has a commented `anubis` service:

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

1. Download the default bot policy file of your Anubis version to `/opt/anubis.yaml` **before** you start the container (otherwise Docker creates a folder with that name): `https://raw.githubusercontent.com/TecharoHQ/anubis/refs/tags/<version>/data/botPolicies.yaml`.
2. In that file set the status codes to 401 and 403. Without this the challenge answers with a success code and nobody is checked.
   ```yaml
   status_codes:
     CHALLENGE: 401
     DENY: 403
   ```
3. Uncomment the service and start it: `docker compose up -d anubis`. Keep `TARGET` as one single space (Anubis must not forward requests itself, NPMpro does that) and keep `POLICY_FNAME` and the volume, or Anubis uses its built-in policy with the default status codes.
4. In NPMpro set **Anubis upstream** in Settings, Forward authentication to `http://127.0.0.1:8923` (or set `AUTH_REQUEST_ANUBIS_UPSTREAM`).
5. In the proxy host choose **Auth Request** `anubis` and save.

NPMpro reserves `/.within.website/` on the protected host for Anubis.

**Custom images:** to replace the "allow", "checking" and "blocked" images, put your images as `happy.webp`, `pensive.webp` and `reject.webp` into `/opt/npmpro/public/anubis` and turn on **Custom Anubis images** in Settings, Forward authentication. It is on by default when all three files exist and are not empty; `AUTH_REQUEST_ANUBIS_USE_CUSTOM_IMAGES` sets it.

## Tinyauth

[Tinyauth](https://tinyauth.app) is a small login service with local users, OAuth providers (Google, GitHub, any OIDC) and optional TOTP. Run it as described in its documentation, with its domain (for example `auth.example.com`) as its app URL, and create its proxy host as described in [Providers that need their own domain](#providers-that-need-their-own-domain).

1. Set **Tinyauth upstream** in Settings, Forward authentication to `http://127.0.0.1:3000` (or `AUTH_REQUEST_TINYAUTH_UPSTREAM`).
2. In the proxy host of the service choose **Auth Request** `tinyauth` and save.

NPMpro reserves `/tinyauth` on the protected host. It passes `Remote-User`, `Remote-Email`, `Remote-Name`, `Remote-Groups`, `Remote-Sub` and `Authorization` from Tinyauth to your service, so a service with its own HTTP basic auth gets Tinyauth's `Authorization` header instead of the visitor's.

## oauth2-proxy

[oauth2-proxy](https://oauth2-proxy.github.io/oauth2-proxy/) logs visitors in with an OAuth2 or OIDC provider (Google, GitHub, Keycloak, authentik, any OIDC issuer). Run it as described in its documentation, configured for your identity provider, and publish its port on the host, for example `127.0.0.1:4180:4180`. For this setup it needs:

- `--reverse-proxy=true`, so it uses the forwarded headers from NPMpro (without it the redirect addresses are wrong);
- `--set-xauthrequest=true`, so it returns the user and email headers (and `--pass-access-token=true` if your service needs the access token);
- `--whitelist-domain` set to your domain (for example `.example.com`): NPMpro sends the address to return to after the sign-in as a full URL (`rd=https://...`), and oauth2-proxy only redirects to domains on this list, so without it the visitor does not get back to the page they opened;
- `--cookie-domain` set to your domain when it protects several hosts;
- as redirect URL, `https://<protected host>/oauth2/callback`, registered at your identity provider for every protected host (a missing one shows a redirect URI error).

1. Set **OAuth2 Proxy upstream** in Settings, Forward authentication to `http://127.0.0.1:4180` (or `AUTH_REQUEST_OAUTH2PROXY_UPSTREAM`).
2. In the proxy host of the service choose **Auth Request** `oauth2proxy` and save.

NPMpro reserves `/oauth2/` on the protected host, so your service cannot use paths below it. It passes `X-User`, `X-Email` and `X-Access-Token` to your service and forwards the session cookie of oauth2-proxy, also when it is split into several cookies.

### Groups and addresses per host

oauth2-proxy can admit only some users on one host. NPMpro passes a query to its auth check, which an administrator sets in the host's custom nginx config:

1. Write `set $npmpro_oauth2proxy_query "allowed_groups=admins,devs";` in the Advanced tab: in **Custom Nginx Configuration** for the whole host, or in the **Main location** field for `location /` only. For a custom location, write it in its config on the Locations tab.
2. Save, then sign in as a user outside the list: oauth2-proxy refuses the page.

- oauth2-proxy accepts `allowed_groups`, `allowed_emails` and `allowed_email_domains`, each a comma-separated list. Join several with `&`, and write the value URL-encoded (a space is `%20`).
- A value in **Custom Nginx Configuration** also applies inside every location and wins over a location's own value. To give locations different lists, leave it out there and set each location.
- Without a value, the check gets no query.

## VoidAuth

[VoidAuth](https://voidauth.app) is a self-hosted identity provider with forward authentication (proxy auth) and OIDC. Run it as described in its documentation, with its domain as its app URL, and create its proxy host as described in [Providers that need their own domain](#providers-that-need-their-own-domain). Add each protected domain to its proxy auth settings in the VoidAuth admin pages, or access is denied after the login.

1. Set **VoidAuth upstream** in Settings, Forward authentication to `http://127.0.0.1:3000` (or your port; `AUTH_REQUEST_VOIDAUTH_UPSTREAM`).
2. In the proxy host of the service choose **Auth Request** `voidauth` and save.

NPMpro reserves `/api/authz/auth-request` on the protected host. It passes `Remote-User`, `Remote-Groups`, `Remote-Name` and `Remote-Email` to your service.

## Authelia

[Authelia](https://www.authelia.com) is an authentication server with users, two-factor authentication and access rules per domain. The `authelia (modern)` choice uses its AuthRequest endpoint (`/api/authz/auth-request`), which current Authelia versions provide by default. Run it as described in its documentation. In its configuration:

- under `session.cookies`, set `domain` to your parent domain (`example.com`; a protected host outside it sends the visitor back to the portal again) and `authelia_url` to `https://auth.example.com`;
- under `access_control`, add rules for the protected domains (with `default_policy: deny`, a domain without a rule is denied with 403 after the login).

Create its proxy host as described in [Providers that need their own domain](#providers-that-need-their-own-domain).

1. Set **Authelia upstream** in Settings, Forward authentication to `http://127.0.0.1:9091` (or `AUTH_REQUEST_AUTHELIA_UPSTREAM`). Enter the address without a path: a path such as `/api/authz/auth-request` is refused.
2. In the proxy host of the service choose **Auth Request** `authelia (modern)` and save.

NPMpro reserves `/internal/authelia/authz` on the protected host. It passes `Remote-User`, `Remote-Groups`, `Remote-Email` and `Remote-Name` to your service.

## authentik

[authentik](https://goauthentik.io) is an identity provider with users, flows, two-factor authentication and proxy providers. NPMpro talks to the **embedded outpost** of the authentik server; other outposts are not supported, so the upstream must point to the authentik server, not to an outpost container. Run authentik as described in its documentation and publish its https port on the host, for example `127.0.0.1:9443:9443`. In authentik:

1. Create a **Proxy Provider** in the mode **Forward auth (single application)** (not Proxy or Forward auth (domain level)), with the address of the protected host as **External host** (`https://app.example.com`, scheme and domain exactly as the protected host). An **Authorization Flow** is required, for example `default-provider-authorization-implicit-consent`.
2. Create an **Application** that uses this provider: open the arrow beside **New Application** and choose **with Existing Provider...**, because the button itself creates a new provider.
3. Add the application to the **authentik Embedded Outpost** (Applications, Outposts).

In NPMpro, create the proxy host for the authentik web interface as described in [Providers that need their own domain](#providers-that-need-their-own-domain) (scheme `https`, port `9443`), then:

1. Set **Authentik upstream** in Settings, Forward authentication to `https://127.0.0.1:9443` (or `AUTH_REQUEST_AUTHENTIK_UPSTREAM`). NPMpro does not check the certificate of this upstream, so the self-signed certificate of authentik works.
2. In the proxy host of the service choose **Auth Request** `authentik`, or `authentik-send-basic-auth`, and save.

NPMpro reserves `/outpost.goauthentik.io` on the protected host. It passes `X-authentik-username`, `X-authentik-groups`, `X-authentik-entitlements`, `X-authentik-email`, `X-authentik-name` and `X-authentik-uid` to your service and forwards the session cookie of the outpost.

`authentik-send-basic-auth` does the same and also passes the `Authorization` header from authentik to your service. Use it with the **Send HTTP-Basic Authentication** option of the proxy provider, for services that expect HTTP basic auth.
