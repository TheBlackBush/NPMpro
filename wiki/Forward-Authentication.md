# Forward authentication

Forward authentication puts a login (or a bot check) in front of a service that has none of its own, or that you do not want to expose without one. For every request to a protected proxy host, nginx first asks an authentication service (with the nginx `auth_request` module) whether the visitor may pass:

- the service answers 2xx: the request goes on to your service, together with headers that name the user;
- the service answers 401: NPMpro sends the visitor to the login page or the challenge of the service instead. With Anubis and Tinyauth a 403 does the same; with the other providers a 403 is shown to the visitor as 403 Forbidden;
- any other answer, or no answer, ends the request with an error (500).

NPMpro has the nginx side built in for six providers: [Anubis](Forward-Authentication-Providers#anubis), [Tinyauth](Forward-Authentication-Providers#tinyauth), [oauth2-proxy](Forward-Authentication-Providers#oauth2-proxy), [VoidAuth](Forward-Authentication-Providers#voidauth), [Authelia](Forward-Authentication-Providers#authelia) and [authentik](Forward-Authentication-Providers#authentik). You run the provider in its own container, tell NPMpro where it is, and choose it in the proxy host. No custom or advanced nginx config and no extra custom locations are needed.

## Forward authentication or OIDC login?

They are unrelated:

- **Forward authentication** (this page) protects **your proxy hosts**, the services behind NPMpro. It is set in Settings, Forward authentication and in each proxy host.
- **OIDC login** (Settings, Authentication) is the sign-in to the **NPMpro web UI** itself, see [OIDC login](Authentication#oidc-login). It does not protect any proxy host.

You can use the same identity provider for both, but each is set up on its own.

Forward authentication is available for proxy hosts and their custom locations. Redirection hosts, 404 hosts and streams do not have it.

## How it works in NPMpro

### 1. The default upstream (Settings, Forward authentication)

Settings, Forward authentication (administrators) has one field per provider under **Default upstreams**: Anubis upstream, Tinyauth upstream, OAuth2 Proxy upstream, VoidAuth upstream, Authelia upstream and Authentik upstream. A proxy host that uses a provider and has no upstream of its own uses this value. Saving applies at once (nginx is reloaded); if the nginx test fails, nothing is saved and the error is shown.

The upstream is the address where NPMpro reaches the provider, in one of these forms:

- `scheme://host:port`, for example `http://127.0.0.1:9091`, `http://auth-server.lan:4180` or `http://[fd00::5]:3000`. The scheme is `http` or `https`, the port is required, an IPv6 address is written in brackets.
- `scheme://cu_name`, the name of your own nginx `upstream` block whose name starts with `cu_`, defined in `/opt/npmpro/custom_nginx/http_top.conf` (see [Load Balancing](Load-balancing)). Use it to spread the checks over several provider instances.

Not allowed: a path (NPMpro adds the path of each provider itself), whitespace and any of `; { } # " ' $ \`.

With the default `network_mode: host`, NPMpro reaches a provider container through a port that the container publishes on the host, so the upstream is `http://127.0.0.1:<published port>`. Docker container names do not resolve from a container with host networking.

**Variables win.** `AUTH_REQUEST_ANUBIS_UPSTREAM`, `AUTH_REQUEST_TINYAUTH_UPSTREAM`, `AUTH_REQUEST_OAUTH2PROXY_UPSTREAM`, `AUTH_REQUEST_VOIDAUTH_UPSTREAM`, `AUTH_REQUEST_AUTHELIA_UPSTREAM` and `AUTH_REQUEST_AUTHENTIK_UPSTREAM` in `compose.yaml` override the field and lock it in the UI (the badge reads "Set by environment", its tooltip names the variable). A value in the wrong format halts the start: the container keeps running, but NPMpro does not start, and `docker logs npmpro` shows a message that explains the format. Remove the variable and recreate the container (`docker compose up -d`) to manage the field in the UI again.

**Clearing a default is refused while hosts need it.** If proxy hosts use a provider without their own upstream, emptying its default is refused with the message `<provider>_upstream: still used by proxy hosts without their own upstream: ...` and the list of those hosts. Give those hosts their own upstream or choose another Auth Request first.

**No upstream, no save.** A host or location that uses a provider needs an upstream: its own, or the default in Settings, Forward authentication. A save or enable without one is refused. A host that already has none (from a restore or an older version) is shown with the error `Forward authentication: no upstream for <Provider>` (Settings, Forward authentication) until an upstream is set; saving the default brings such hosts back. Any save of the forward authentication settings in Settings, not only one that sets a default, tries again the failed proxy hosts that use a provider whose default upstream is now set (hosts that failed for another reason are left alone): the toast tells how many are online again and how many still fail. See [Usage: Hosts](Usage-Hosts#retry-a-failed-host).

The **Anubis** part of the page has the **Custom Anubis images** switch, see [Anubis](Forward-Authentication-Providers#anubis).

### 2. Choose the provider in the proxy host

1. Open the proxy host (or create one). On the **Details** tab, under **Options**, choose the provider in **Auth Request**: `anubis`, `tinyauth`, `oauth2proxy`, `voidauth`, `authelia (modern)`, `authentik` or `authentik-send-basic-auth`.
2. **Auth Request Upstream** appears below it. Keep it empty to use the default from Settings, Forward authentication, or enter an upstream for this host only (same format as above). A host's own value wins over the default.
3. Save. NPMpro writes the config, tests it, and the host is protected.

**Custom locations** have their own **Auth Request** and **Auth Request Upstream** fields: open the location on the **Custom Locations** tab, the fields are in its **Options**. A custom location's **Auth Request** offers **Same as host** first, the default for new locations: the location is protected like the host, with the host's upstream (with the host on `none` it stays public). Choose `none` to make the path public on purpose: the form then shows a notice while the host itself uses forward authentication. Locations saved before keep their value.

One host has one upstream per provider: a save that sets two different upstreams for one provider (on the host and a location, or on two locations) is refused; leave the location's upstream empty to use the host's. The upstream used is the host's own; if the host has none, the one an enabled location sets; otherwise the default from Settings, Forward authentication.

### Things to know for every provider

- **Overrides:** a proxy host can override the default upstream of a provider on its own. A main location's override takes precedence over any custom location's override.
- **Access lists and Satisfy Any:** an access list on the same host still applies: the visitor needs to pass both. If the first access list uses Satisfy Any, a matching rule or a valid user skips the Auth Request too. The host dialog warns about this.
- **mTLS:** on the **TLS** tab, with an mTLS certificate and **Make mTLS Optional**, the switch **mTLS bypass Auth Request** lets clients with a valid client certificate skip the forward authentication. Clients without one get the normal login.
- **Headers from clients:** a client's own copies of the identity headers (`Remote-*`, `X-User`, `X-Email`, `X-Access-Token`, `X-Auth-Request-*`, authentik's user headers and the others in [Headers from clients](Security-Network-and-TLS#headers-from-clients)) are removed on every host, with or without forward authentication; the upstream and the provider only see the values NPMpro sets.
- **Helper paths:** NPMpro adds the paths that the provider needs to the protected host (listed in each section below). They take precedence over your service for these paths, so your service cannot use them.
- **No upstream at all:** if a host uses a provider and neither the host nor the default has an upstream, the nginx test fails and the host shows a red "Config error". Set the default or the host's upstream.
- **Apps and APIs:** a mobile app, a sync client or another server that calls the protected host cannot log in through a browser page. Leave the paths they use unprotected with a custom location (Auth Request `none`), or protect the host differently.

## Troubleshooting

- **"Config error" on the host:** click the status to see the nginx message. Usually no upstream is set for the chosen provider, or the custom or advanced config of the host conflicts with a helper path.
- **500 error on every request:** the provider cannot be reached at the upstream, or it answers with something other than 2xx, 401 or 403. Check that the container runs, that its port is published on `127.0.0.1`, and test it from the host, for example `curl -i http://127.0.0.1:9091`. The nginx error log in `docker logs npmpro` names the failing auth request.
- **Login loop:** the cookie of the provider is not sent back. Check the cookie domain and app URL settings of the provider and that the protected host and the provider domain share the parent domain.
- **The service is reachable without login on some paths:** these paths are custom locations set to `none` (or saved before Same as host existed), or the first access list uses Satisfy Any.

For other problems see [Troubleshooting](Troubleshooting).
