# Forward authentication

Read this page to put a login (or a bot check) in front of a proxy host whose service has none of its own. For every request to a protected proxy host, nginx first asks an authentication service (with the nginx `auth_request` module) whether the visitor may pass:

- 2xx: the request goes on to your service, together with headers that name the user;
- 401: the visitor is sent to the login page or the challenge of the service (with Anubis and Tinyauth a 403 does the same, with the other providers a 403 is shown as 403 Forbidden);
- anything else, or no answer: the request ends with an error (500).

NPMpro has the nginx side built in for six providers, compared in [Forward authentication: Providers](Forward-Authentication-Providers#which-provider). You run the provider in its own container, tell NPMpro where it is, and choose it in the proxy host. No custom or advanced nginx config and no extra custom locations are needed. Set up your provider first ([Forward authentication: Providers](Forward-Authentication-Providers)), then follow this page.

| I want to... | Page |
| --- | --- |
| Tell forward authentication from OIDC login | [Forward authentication or OIDC login?](#forward-authentication-or-oidc-login) |
| Set the default upstream of a provider | [The default upstream](#1-the-default-upstream-settings-forward-authentication) |
| Protect a proxy host or a location | [Choose the provider in the proxy host](#2-choose-the-provider-in-the-proxy-host) |
| Compare and set up a provider | [Forward authentication: Providers](Forward-Authentication-Providers) |
| Fix a login loop or a 500 error | [Troubleshooting](#troubleshooting) |

## Forward authentication or OIDC login?

They are unrelated:

- **Forward authentication** (this page) protects **your proxy hosts**, the services behind NPMpro. It is set in Settings, Forward authentication and in each proxy host.
- **OIDC login** (Settings, Authentication) is the sign-in to the **NPMpro web UI** itself, see [OIDC login](Authentication#oidc-login). It does not protect any proxy host.

You can use the same identity provider for both, but each is set up on its own.

Forward authentication is available for proxy hosts and their custom locations. Redirection hosts, 404 hosts and streams do not have it.

## How it works in NPMpro

### 1. The default upstream (Settings, Forward authentication)

Settings, Forward authentication (administrators) has one field per provider under **Default upstreams**. A proxy host that uses a provider and has no upstream of its own uses this value. Saving applies at once; if the nginx test fails, nothing is saved and the error is shown.

The upstream is the address where NPMpro reaches the provider, in one of these forms:

- `scheme://host:port`, for example `http://127.0.0.1:9091`, `http://auth-server.lan:4180` or `http://[fd00::5]:3000`. The scheme is `http` or `https`, the port is required, an IPv6 address is written in brackets.
- `scheme://cu_name`, the name of your own nginx `upstream` block whose name starts with `cu_`, defined in `/opt/npmpro/custom_nginx/http_top.conf`. Use it to spread the checks over several provider instances (see [Load Balancing](Load-balancing)).

Not allowed: a path (NPMpro adds the path of each provider), whitespace and any of `; { } # " ' $ \`.

With the default `network_mode: host`, NPMpro reaches a provider container through a port that the container publishes on the host, so the upstream is `http://127.0.0.1:<published port>`. Docker container names do not resolve from a container with host networking.

**Variables win.** Each field has a variable in `compose.yaml` (`AUTH_REQUEST_<PROVIDER>_UPSTREAM`, the exact names are in [Forward authentication: Providers](Forward-Authentication-Providers#which-provider)). It overrides the field and locks it in the UI. A value in the wrong format halts the start: the container keeps running, but NPMpro does not start, and `docker logs npmpro` explains the format. Remove the variable and recreate the container (`docker compose up -d`) to manage the field in the UI again.

**Clearing a default is refused while hosts need it.** If proxy hosts use a provider without their own upstream, emptying its default is refused with the message `<provider>_upstream: still used by proxy hosts without their own upstream: ...` and the list of those hosts. Give those hosts their own upstream or choose another Auth Request first.

**No upstream, no save.** A host or location that uses a provider needs an upstream: its own, or the default in Settings, Forward authentication. A save or enable without one is refused. A host that already has none (for example after a restore) shows the error `Forward authentication: no upstream for <Provider> (Settings, Forward authentication)` until an upstream is set. Any save of the forward authentication settings retries the failed hosts whose provider now has a default, and the toast tells how many are online again. See [Usage: Hosts](Usage-Hosts#retry-a-failed-host).

### 2. Choose the provider in the proxy host

1. Open the proxy host (or create one). On the **Details** tab, under **Options**, choose the provider in **Auth Request**: `anubis`, `tinyauth`, `oauth2proxy`, `voidauth`, `authelia (modern)`, `authentik` or `authentik-send-basic-auth`.
2. **Auth Request Upstream** appears below it. Keep it empty to use the default from Settings, Forward authentication, or enter an upstream for this host only (same format as above). A host's own value wins over the default.
3. Save. NPMpro writes the config, tests it, and the host is protected.

**Custom locations** have their own **Auth Request** and **Auth Request Upstream** fields: open the location on the **Custom Locations** tab, the fields are in its **Options**. A custom location's **Auth Request** offers **Same as host** first, the default for new locations: the location is protected like the host, with the host's upstream (with the host on `none` it stays public). Choose `none` to make the path public on purpose: the form then shows a notice while the host itself uses forward authentication. Existing locations keep their value.

One host has one upstream per provider: a save that sets two different upstreams for one provider (on the host and a location, or on two locations) is refused; leave the location's upstream empty to use the host's. The upstream used is the host's own, then the one an enabled location sets, then the default from Settings, Forward authentication.

### Things to know for every provider

- **Access lists and Satisfy Any:** an access list on the same host still applies: the visitor needs to pass both. If the first access list uses Satisfy Any, a matching rule or a valid user skips the Auth Request too. The host dialog warns about this. An access list **with users** and without Satisfy Any does not work together with an Auth Request: the browser never asks for the user and password, so visitors cannot get in. Use only addresses or countries in that list.
- **mTLS:** on the **TLS** tab, with an mTLS certificate and **Make mTLS Optional**, the switch **mTLS bypass Auth Request** lets clients with a valid client certificate skip the forward authentication. Clients without one get the normal login.
- **Headers from clients:** a client's own copies of the identity headers are removed on every host, so your service only sees the values NPMpro sets (list: [Headers from clients](Security-Network-and-TLS#headers-from-clients)).
- **Helper paths:** NPMpro adds the paths that the provider needs to the protected host (named in each provider's section). They take precedence over your service, so your service cannot use them.
- **Apps and APIs:** a mobile app, a sync client or another server that calls the protected host cannot log in through a browser page. Leave the paths they use unprotected with a custom location (Auth Request `none`), or protect the host differently.

## Troubleshooting

- **"Config error" on the host:** click the status to see the nginx message. Usually no upstream is set (see No upstream, no save above), or the custom or advanced config of the host conflicts with a helper path.
- **500 error on every request:** the provider cannot be reached at the upstream, or it answers with something other than 2xx, 401 or 403. Check that the container runs and that its port is published on `127.0.0.1` (test with `curl -i http://127.0.0.1:9091`). `docker logs npmpro` names the failing auth request.
- **Login loop:** the cookie of the provider is not sent back. Check its cookie domain and app URL and that the protected host and the provider domain share the parent domain.
- **The service is reachable without login on some paths:** these paths are custom locations set to `none`, or the first access list uses Satisfy Any.

For other problems see [Troubleshooting](Troubleshooting).
