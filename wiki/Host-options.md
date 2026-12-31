# Host options

Notes on some options of proxy hosts, redirection hosts, 404 hosts and streams. Many forms have changed compared to nginx-proxy-manager, so check them when you migrate (see [Migrating from Nginx Proxy Manager](Migrating-from-Nginx-Proxy-Manager)). The rate limit has its own page: [Rate limiting](Rate-limiting).

## Paths and locations

- **Forward Hostname / IP / Path:** with the scheme `path` this is a folder and nginx works as a file server. With another scheme it is an IP or domain, and you can append a path (`127.0.0.1/path`) to proxy to a subpath. Only administrators can put a request variable (`$`) in this field.
  - Mount your files under `/var/www` for the `path` scheme (see the commented volume in `compose.yaml`). Users who are not administrators can only use an absolute path inside `/var/www` (no `..`, no nginx variables); only administrators can serve another folder.
  - With the scheme `path`, a folder ending in `/` replaces the path of the location (nginx `alias`). A folder without a final `/` gets the whole request path appended (nginx `root`).
  - A custom location serving a folder (a prefix location whose target ends in `/`) must itself end in `/`, for administrators too. A location saved earlier keeps saving.
- **Forward Port (optional):** the port of the upstream. With the scheme `path`, a number above 0 is the PHP version whose PHP-FPM socket runs the PHP files, and 0 serves files only.

When the forward target of a custom location has a path, that path replaces the path of the location. Otherwise the request path is sent unchanged:

| Custom location | Forward to | Request | Reaches the upstream as |
| --- | --- | --- | --- |
| `/cdf` | `127.0.0.1/abc` | `/cdf/abc` | `/abc/abc` |
| `/cdf/` | `127.0.0.1/` | `/cdf/abc` | `/abc` |
| `/cdf` | `127.0.0.1` | `/cdf/abc` | `/cdf/abc` |

**To protect only a part of an app,** put the access list or forward authentication on the host and make only the locations public that must be open. Leave the other locations on the host's setting. A location stricter than its host only works when the app reads every path like nginx, for example upper and lower case.

### Paths that are refused

A proxy host with a custom location that is turned on answers 400 to:

- **A `..` segment** (`/files/../list`), also percent-encoded, with a backslash for the slash or a `;` after the dots. Names such as `a..b` and a `..` after the `?` pass. Browsers resolve `..` before they send a request; scripts and API clients must do the same.
- **A segment that starts with `;`** in the middle of a path (`/files/;x/list`), also with a dot before the `;`. A `;` elsewhere passes.

### ACME challenges and custom locations

NPMpro answers `/.well-known/acme-challenge/` itself on every proxy, redirection and 404 host, to request and renew Let's Encrypt certificates over the HTTP challenge.

- **To pass the challenges to the upstream** (it gets its own certificates with its own ACME client), add a custom location with exactly the path `/.well-known/acme-challenge/` (with the final `/`) and the type empty or `^~`. It replaces NPMpro's location for that host. Other types (`=`, `~`, `~*`), the path without the final `/` and a disabled location do not replace it.
- **NPMpro can then neither request nor renew** a certificate for that host's domains over the HTTP challenge, because the challenge reaches the upstream. The location's form says so while the host uses such a certificate. Use a certificate with the DNS challenge (or an uploaded one), or let the upstream handle TLS. Maintenance mode also lets these requests through to the upstream.
- **Leave the access list and forward authentication off** for that location: they apply to the challenge requests too.
- **Regex locations** (yours, in the Advanced tab or in a `custom_nginx` file) never take the requests of NPMpro's built-in `^~` locations: `/.well-known/acme-challenge/`, `/.within.website/` (Anubis), `/oauth2/` (oauth2-proxy) and `/outpost.goauthentik.io` (authentik).

## Behaviour

- **Custom nginx config** (the Advanced tab, the config of the `location /` block, the config of custom locations and of streams): only administrators can set or change it, because it runs with the rights of nginx. Other users see a stored value read-only and can still save the host as long as they keep it.
- **Send noindex header and block some user agents:** adds a header to all responses that says the site should not be indexed, and closes the connection of crawlers that are recognised by their user agent.
- **Disable Crowdsec Appsec:** turns AppSec off for one host or one location. It only has an effect when AppSec is configured.
- **Disable bot detection:** turns off only CrowdSec's bot detection for one host or one location, for apps that cannot solve the browser check. The other AppSec checks stay on. CrowdSec needs a small rule for it: [Turn it off for one host](CrowdSec-Bot-detection#turn-it-off-for-one-host).
- **Response buffering:** how nginx passes the answer of the upstream to the client. It applies to the http and https schemes only, and each custom location has its own mode.

  | Mode | What nginx does | Use it for |
  | --- | --- | --- |
  | On (auto) | Buffers the answer in memory, and on disk when it is large | Most upstreams (the default) |
  | On (forced) | The same, and ignores the upstream's `X-Accel-Buffering` header | An upstream that switches buffering off where it should not; live answers then arrive late |
  | RAM only (auto) | Buffers in memory only, about 1 MiB per connection, never on disk | Video streams, or to avoid disk writes |
  | RAM only (forced) | The same, and ignores `X-Accel-Buffering` | Nextcloud and other upstreams that switch buffering off only to avoid disk writes |
  | Off (auto) | Passes the answer on as it arrives | Server-sent events, long polling and live streams of an upstream that does not send `X-Accel-Buffering: no` |
  | Off (forced) | The same, and ignores `X-Accel-Buffering` | An upstream that asks for buffering on live answers |

  - With an auto mode the upstream can switch buffering for one answer with `X-Accel-Buffering: yes` or `no`.
  - With RAM only, a slow client slows the transfer from the upstream instead of filling the disk.
  - In the Advanced tab's **Main location** field or in a custom location's config, your own `proxy_buffering` line clashes with an Off mode and your own `proxy_max_temp_file_size` line with a RAM only mode: nginx refuses the host. On (auto) and On (forced) write neither. A `proxy_ignore_headers` line of your own in the same field adds its headers to the mode's.
  - The same lines in the **Server block** field apply to the whole host. A mode's line in a location replaces them there: a forced mode's `proxy_ignore_headers` replaces yours instead of adding to it. On (auto) writes no line, so your Server block lines still apply.
- **Disable Request Buffering:** keep buffering on in most cases. Turn it off, for example, to upload huge files over a fast and stable connection to the upstream. It affects the connection from NPMpro to the upstream. Turning it on also turns on Disable Crowdsec Appsec, because AppSec needs the buffered request body.
- **Enable compression by upstream:** lets the upstream compress its answers. Keep it off unless your upstream serves precompressed files, or misbehaves without it (for example Collabora in Nextcloud All-in-One).
- **Enable fancyindex:** shows a list of the files in a folder when it has no index file. Turn it on only when you need that list.
- **X-Frame-Options:** `none` removes the header, `SAMEORIGIN` and `DENY` set it to that value, and `upstream` keeps what the upstream sends.

Websocket upgrades always pass to the upstream, there is no option for them. A request with `Upgrade: h2c` is never passed, so a client that sends `websocket, h2c` in one header loses the whole upgrade.

## TLS

- **Force HTTPS** redirects the host's plain http visits to https. An administrator can do it for every host with a certificate at once: [Redirect all HTTP to HTTPS](Security-Network-and-TLS#redirect-all-http-to-https). While it is on, a host with a certificate and Force HTTPS off says so beside Force HTTPS.
- **Force HTTPS and the HTTP challenge:** with Force HTTPS, plain http requests are redirected to https, except `/.well-known/acme-challenge/`, which is answered on http. A host with required mTLS (it always has Force HTTPS, and its https side refuses a request without a client certificate) therefore still gets and renews Let's Encrypt certificates over the HTTP challenge. With a custom location that takes the challenge path over, these plain http requests reach that location.
- **Reuse Key** (a certificate option): scheduled renewals keep the private key of the certificate instead of creating a new one. Keep it off unless you need a fixed key, for example for TLSA records or public key pinning. Renew in the UI always creates a new key.

## Streams

- **Forward host and port:** the forward host follows the same rule as for a proxy host: only administrators can put a request variable (`$`) in it. The forward port is empty (the incoming port is used), `$server_port` or a port from 1 to 65535.
- **Incoming port:** a port or a range of at most 1000 ports (split a bigger span into several streams). The ports NPMpro listens on itself are refused for the protocols the stream uses: `HTTP_PORT` (TCP), `HTTPS_PORT` (TCP, and UDP while HTTP/3 is on) and `NPM_PORT` (TCP). UDP on the HTTP or admin port stays possible. A stream saved earlier on such a port keeps saving while its port and protocols stay, but cannot be enabled again.
- **TLS to upstream:** nginx connects to the target over TLS. Turn it on only when the target speaks TLS. It is off for a stream with UDP forwarding.
- **PROXY protocol:** sends the client address to the upstream as PROXY protocol v1 or v2. nginx only supports v2 over UDP, so a stream with UDP forwarding saves v1 as v2, and then the TCP side of a stream with both TCP and UDP forwarding also sends v2.

## Landing pages per host

What visitors see when a host cannot answer is chosen per host, with **Global setting** following Settings, Landing pages. See [Landing pages](Landing-pages).

- Proxy host, Pages tab: the **Maintenance mode** switch and the choices for **Page not found**, **Upstream error** and **Maintenance**, each with an NPMpro page, a **Custom page** or (for the first two) the site's or the upstream's own answer.
- 404 host, **Page**: the page shown for every request.
- Access list, **Denied page**: what an access list shows to a visitor it turns away, also **nginx's plain page**.
