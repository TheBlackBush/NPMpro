# Host options

Notes on some options of proxy hosts, redirection hosts, 404 hosts and streams. Many forms have changed compared to nginx-proxy-manager, so check them when you migrate (see [Migrating from Nginx Proxy Manager](Migrating-from-Nginx-Proxy-Manager)).

- Forward Hostname / IP / Path: if the scheme is set to path you can just put here a path in and nginx works as a file server, otherwise you need to input ip/domain, you can also append a path to the ip/domain like `127.0.0.1/path` to proxy to a subpath. Only administrators can put a request variable (`$`) in this field.
  - Mount your files under `/var/www` for the `path` scheme (see the commented volume in `compose.yaml`). Users who are not administrators can only use an absolute path inside `/var/www` (no `..`, no nginx variables); only administrators can serve another folder.
  - For custom locations with a set path, the path of the location will be stripped. So a request `GET /cdf/abc` to a custom location `/cdf` which proxies to `127.0.0.1/abc` will proxy to `127.0.0.1/abc/abc`, a custom location `/cdf/` which proxies to `127.0.0.1/` will proxy to `127.0.0.1/abc`  and a custom location `/cdf` which proxies to `127.0.0.1` will proxy to `127.0.0.1/cdf/abc`
  - If the scheme is set to `path`, a path ending with a `/` will be searched relative to the custom location (is uses nginx alias) and a path ending without a `/` will be searched relative to the main `/` location (it uses nginx root)
- Forward Port (optional): port of upstream or php version if scheme is `path`
- Stream forward host and port: the forward host of a stream follows the same rule, only administrators can put a request variable (`$`) in it. The forward port of a stream is empty (the incoming port is used), `$server_port` or a port from 1 to 65535.
- Stream incoming port: a port or a range of at most 1000 ports (a bigger span can be split into several streams). The ports NPMpro listens on itself are refused for the protocols the stream uses: HTTP_PORT (TCP), HTTPS_PORT (TCP, and UDP while HTTP/3 is on) and NPM_PORT (TCP). UDP on the HTTP or admin port stays possible. A stream already stored on such a port keeps saving while its port and protocols stay; enabling it again is refused.
- Custom location serving a folder: a prefix location whose path target ends in / (served with alias) must itself end in /, for administrators too; otherwise /files../ would reach the parent folder. A location stored before keeps saving.
- ACME challenges in a custom location: NPMpro answers `/.well-known/acme-challenge/` itself on every proxy, redirection and 404 host, so that it can request and renew Let's Encrypt certificates over the HTTP challenge. When the upstream needs these requests instead (it gets its own certificates with its own ACME client), add a custom location with exactly the path `/.well-known/acme-challenge/` (with the trailing slash) and the type empty or `^~`: it replaces NPMpro's location for that host. Other types (`=`, `~`, `~*`) and the path without the trailing slash do not replace it, and a disabled location does not either. From then on NPMpro can neither request nor renew a certificate for that host's domains over the HTTP challenge, because the challenge reaches the upstream; the location's form says so while the host uses such a certificate. Maintenance mode lets these requests through as before, so they reach the upstream too. Use a certificate with the DNS challenge (or an uploaded one) for the host, or let the upstream handle TLS. The location's access list and forward authentication apply to these requests too, so leave them off for the challenges to reach the upstream. NPMpro's built-in locations `/.well-known/acme-challenge/`, `/.within.website/` (Anubis), `/oauth2/` (oauth2-proxy) and `/outpost.goauthentik.io` (authentik) are `^~` locations: a regex location (yours, or one in the Advanced tab or a `custom_nginx` file) never takes their requests.
- Force HTTPS and the HTTP challenge: with Force HTTPS, plain http requests are redirected to https, except `/.well-known/acme-challenge/` (the path after nginx normalised it, so `/../` tricks are redirected), which is answered on http. A host with required mTLS (it always has Force HTTPS, and its https side refuses a request without a client certificate) therefore still gets and renews Let's Encrypt certificates over the HTTP challenge. With a custom location that takes the challenge path over, these plain http requests now reach that location.
- Custom nginx config (the Advanced tab, the config of the `location /` block, the config of custom locations and of streams): only administrators can set or change it, because it runs with the rights of nginx. Other users see a stored value read-only and can still save the host as long as they keep it. After upgrading, administrators should review the custom nginx config of hosts owned by other users, since it could be set by anyone with the manage permission before.
- Send noindex header and block some user agents: This does what is says, it appends a header to all responses which says that the site should not be indexed while blocking requests of crawlers based on the user agent sent with the request
- Disable Crowdsec Appsec: this will disable crowdsec appsec only for one host/one location, this will only do something if appsec is configured
- Disable Response Buffering: Most time you want keep buffering enabled, you may want to disable this if you for example want to stream videos and you have a fast and stable connection to the upstream server, this effects the connection from the upstream server to NPMpro
- Disable Request Buffering: Most time you want keep buffering enabled, request buffering will always be enabled if crowdsec appsec is enabled, you may want to disable this if you for example want to upload huge files and have a fast and stable connection to the upstream server, this effects the connection from the NPMpro to the upstream server
- Enable compression by upstream: this will allow the backend to compress files, it is recommended to keep this disabled unless your backend provides precompressed assets, there may be cases where this is needed since otherwise the upstream missbehaves for some reason (like collabora in nextcloud all-in-one)
- Enable fancyindex: this will enabled fancyindex, which shows a index of all files in the folder if there is no index file, only enable this if you know what you are doing and you need the index
- Websockets: this button was removed, websockets are now always enabled
- Reuse Key: this will make the new cert always keep its key unless you force renew it, it is recommended to keep this disabled (not to keep the key), a reason to keep the key would be TLSA/pubkey pinning
- TLS to upstream (for Streams): This can be used if your stream target already uses tls but you want to override it with a NPMpro cert, do not enable if you don't set a new cert, since this will downgrade the connecting to be unencrypted
- PROXY protocol (for Streams): sends the client address to the upstream as PROXY protocol v1 or v2. nginx only supports v2 over UDP, so a stream with UDP forwarding saves v1 as v2, and then the TCP side of a stream with both TCP and UDP forwarding also sends v2
- X-Frame-Options: will control the X-Frame-Options header, none will remove the header, SAMEORIGIN/DENY will set it to these values and upstream will keep what upstream sends

## Landing pages per host

What visitors see when a host cannot answer is chosen per host, with **Global setting** following Settings, Landing pages. See [Landing pages](Landing-pages).

- Proxy host, Pages tab: the **Maintenance mode** switch and the choices for **Page not found**, **Upstream error** and **Maintenance**, each with an NPMpro page, a **Custom page** or (for the first two) the site's or the upstream's own answer.
- 404 host, **Page**: the page shown for every request.
- Access list, **Denied page**: what an access list shows to a visitor it turns away, also **nginx's plain page**.

## Access lists

When using multiple Access Lists on a Proxy Host or a Proxy Location, they are evaluated in a top-down order from the UI.
The `Satisfy Any` or `Pass Auth to Upstream` only get applied if they are set on the first Access List assigned to a proxy host/location. More on access lists: [Usage](Usage#access-lists).

## Rate limiting

A host can limit how many requests each client IP may send. nginx counts the requests per client address (`limit_req`) and refuses or slows down the ones over the limit. It is set per host, for proxy hosts (and their custom locations), redirection hosts and 404 hosts. Streams have their own connection limit, see [Streams](#streams). The limit is off for every host until you turn it on. Set it in the Rate limit card on the Advanced tab of the host window (see [In the host window](#in-the-host-window)), or through the API and the MCP tools (the fields below).

The client address is the one nginx sees after the trusted proxies are applied. Behind another proxy, load balancer or tunnel set Trusted proxy IPs (Settings, Network) first: otherwise every visitor shares the proxy's address and one limit hits all of them.

### Fields

| API field | Default | Range | Meaning |
| --- | --- | --- | --- |
| `npmpro_rate_limit_enabled` | `false` | | Turns the limit on |
| `npmpro_rate_limit_rate` | 10 | 1 to 10000 | Requests allowed per unit and client |
| `npmpro_rate_limit_unit` | `s` | `s` or `m` | Per second (`r/s`) or per minute (`r/m`) |
| `npmpro_rate_limit_burst` | 20 | 0 to 10000 | Requests above the rate that are still accepted at once (burst 0 means none) |
| `npmpro_rate_limit_excess` | `nodelay` | `nodelay`, `delay`, `delay_all` | How requests inside the burst are handled, see below |
| `npmpro_rate_limit_delay` | 0 | 0 to 10000 | Only with `delay`: from 1 to the burst minus 1 |
| `npmpro_rate_limit_status` | 429 | 429 or 503 | Status of a refused request |
| `npmpro_rate_limit_dry_run` | `false` | | Count and log only, refuse nothing |
| `npmpro_rate_limit_exclude` | empty | at most 100 entries | IPv4 or IPv6 addresses or CIDR ranges that are never limited |
| `npmpro_rate_limit_private` | `false` | | `true`: also limit private addresses |

A value that does not apply to the chosen mode (for example the delay while the excess mode is not `delay`) is kept but not checked and not used.

### Excess modes

- **`nodelay`:** requests inside the burst are served at once. Only requests beyond the burst are refused.
- **`delay`:** the first `delay` requests of the burst are served at once, the rest of the burst is slowed down to the rate. Beyond the burst requests are refused.
- **`delay_all`:** every request above the rate is slowed down to the rate, up to the burst. Beyond the burst requests are refused.

### Status and dry run

A refused request gets status 429 (Too Many Requests) or 503 (Service Unavailable). On a proxy host with an upstream error page set (see [Landing pages per host](#landing-pages-per-host)), a 503 shows that page. Redirection and 404 hosts show nginx's own page for a 503.

With dry run on, nothing is refused: requests over the limit are served and nginx writes the same error log line marked as a dry run. Use it to find a good rate before you enforce it. Dry run lines never trigger a CrowdSec ban, see [CrowdSec](CrowdSec-Protection#rate-limiting).

### Exclusions and private addresses

Addresses and ranges in the exclusions are never limited. They are checked on every save, also while the limit is off, so a bad entry is refused at once. Each entry is stored as its network: `198.51.100.5/24` becomes `198.51.100.0/24`, `203.0.113.7/32` becomes `203.0.113.7`, IPv6 is written compressed in lower case, and an entry for a network already in the list is dropped. A range inside a wider one in the list is kept.

Private and local addresses are never limited by default. It is the same list as for country rules, see [Private and local addresses](Security-Geoblocking#private-and-local-addresses). Turn on `npmpro_rate_limit_private` to limit them too, for example to test from your own network.

### Custom locations

Each custom location of a proxy host has a rate limit mode (`npmpro_rate_limit_mode`):

- **`host`** (default): the location uses the host's limit and shares the host's budget with the rest of the host.
- **`own`:** the location has its own rate, unit, burst, excess mode and delay (`npmpro_rate_limit_rate`, `_unit`, `_burst`, `_excess` and `_delay` on the location). It replaces the host's limit there and has a budget of its own. It uses the host's status, dry run and exclusions.
- **`off`:** no limit in this location.

Location settings apply only while the host's limit is on.

### Presets

The Rate limit card offers these presets; through the API set the values yourself:

| Preset | Rate | Burst | Excess |
| --- | --- | --- | --- |
| Relaxed | 50 r/s | 200 | `nodelay` |
| Normal | 10 r/s | 20 | `nodelay` |
| Strict | 2 r/s | 10 | `nodelay` |
| API | 5 r/s | 10 | `delay` after 5 (`npmpro_rate_limit_delay` 5) |

The other presets leave `npmpro_rate_limit_delay` at its default.

### What is never limited

The limit sits inside the host's main location and its custom locations only, so these are never limited:

- the certificate challenge (`/.well-known/acme-challenge/`), also a custom location that serves only the challenge unless it has its own limit
- landing pages and country refusal pages
- the helper paths of forward authentication
- the maintenance page
- the admin UI port

Answers NPMpro gives before the request reaches the location (the redirect to https, the mTLS refusal) are not limited either.

### Memory

Each limited host uses 1 MB of shared memory in nginx, plus 1 MB for every location with its own limit. One MB holds about 8,000 client addresses. When the zone is full, nginx drops the least recently used client entries to make room, so those clients start with a fresh budget again; only if no room can be made is a request refused with an error. A busy host with more distinct clients than that therefore limits less strictly. Size the table for your peak number of distinct clients.

| Limited hosts | Shared memory |
| --- | --- |
| 10 | 10 MB |
| 100 | 100 MB |
| 500 | 500 MB |

Add 1 MB for each location with its own limit.

### Your own limit_req

A `limit_req` in the advanced config of a host or a location applies as well. When several limits apply to a request, all of them must pass.

### Names in the log

Refused requests are written to the error log (`limiting requests, excess: ... by zone "npmpro_rl_proxy_5"`). The zone name is `npmpro_rl_<type>_<id>` with the host type (`proxy`, `redirection`, `dead`) and the host's id, and `npmpro_rl_<type>_<id>_loc_<n>` for a location with its own limit. A request that is only delayed is logged as `delaying request, excess: ...` (warning level), not as a refusal. See [Troubleshooting](Troubleshooting#visitors-get-429-too-many-requests). CrowdSec can ban clients that keep hitting a limit: [CrowdSec](CrowdSec-Protection#rate-limiting). The limit is checked before the CrowdSec bouncer, so a banned client that is over the limit gets the limit's 429 or 503 instead of the ban page; it is still refused.

### In the host window

On the **Advanced** tab of a proxy host, a redirection host or a 404 host, the **Rate limit** card holds the settings above. It starts closed: its title line shows a summary (Off; or On, the rate and burst such as `10/s · burst 20`, the status and dry run) and the On/Off switch. Turning the switch on opens the card; turning it off leaves it as it is. Its labels are the ones the window shows:

- **The switch in the card's title** (named Limit requests per client IP for screen readers): turns the limit on. Every client IP gets its own limit.
- **Preset**: **Relaxed**, **Normal**, **Strict** or **API** fill in the rate, unit, burst and excess handling from the presets table. When the values are changed by hand and match no preset, the select shows **Custom**.
- **Rate**, **Unit** (**per second** or **per minute**) and **Burst**.
- **More options**: a line with a summary of what it holds (`Status 429 · serve at once · no exclusions`, plus `count and log only` and `private addresses too` when on). It opens by itself when the window opens with one of these values other than the default, when the API preset sets Delay after, and when a save is refused because of one of them; it never closes by itself. Its lines are the next five items.
- **Excess requests**: **Serve at once**, **Delay after** (its number, the delay, is used only with this choice) or **Delay all**.
- **Status**: **429 Too Many Requests** or **503 Service Unavailable**. On a proxy host, with **503** chosen, a hint says that visitors see the host's upstream error page when one is set; redirection and 404 hosts show nginx's own page.
- **Count and log only**: the dry run.
- **Exclusions**: one IP address or CIDR range per line, at most 100. These clients are never limited.
- **Also limit private addresses**: private and local addresses are never limited unless this is on.

The card also shows notes. Behind another proxy, set Trusted proxy IPs (Settings, Network) first. When **Write log files** is off, an administrator also sees a note that the limit lines go only to the container log. When the CrowdSec bouncer is on, an administrator sees that CrowdSec can ban clients that keep hitting the limit, with a link to [CrowdSec, Rate limiting](CrowdSec-Protection#rate-limiting).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/rate-limit-card-dark.png">
  <img alt="The Rate limit card on the Advanced tab of a proxy host, open, with the preset, rate and burst, and More options open" src="images/rate-limit-card-light.png" width="720">
</picture>

Each custom location of a proxy host has a **Rate limit** part, with a **Limit** select: **Host's limit**, **Own limit** or **No limit**. These are the modes described in [Custom locations](#custom-locations). **Own limit** shows the preset, rate, unit and burst, with excess and delay under **More options**. While the host's limit is off, the part says "Turn on the rate limit on the Advanced tab to limit this location".

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/rate-limit-location-dark.png">
  <img alt="The Rate limit part of a custom location, with the Limit select set to Own limit" src="images/rate-limit-location-light.png" width="720">
</picture>

### Streams

A stream has its own connection limit, not the request limit above. Set it in the **Connection limit** card on the Advanced tab of the stream. The card starts closed with a summary (Off; or On, the connections and dry run) and the switch in its title. A limit counts the connections one client IP holds open at once, and a connection over the limit is closed (for UDP, the datagrams of a new session are dropped). It is off until you turn it on. Through the API, set `npmpro_rate_limit_enabled`, `npmpro_rate_limit_connections` (1 to 100000, default 10) and `npmpro_rate_limit_dry_run` on the stream.

- **The switch in the card's title** (named Limit connections per client IP for screen readers): turns the limit on.
- **Max connections per client IP:** the number of connections one client IP may hold at once. TCP connections and UDP sessions are counted apart, so a client has one count for TCP and another for UDP.
- **Count and log only:** the dry run. Nothing is closed; connections over the limit are logged as a dry run.

The stream sees the address of the client that connects to it, never `X-Forwarded-For`. Behind a TCP proxy or load balancer all clients share one address and one limit. There is no exclusion list for streams, so every client is counted.

A refused connection is written to the error log as `limiting connections by zone "npmpro_rl_stream_<id>"`, and in dry run as `limiting connections, dry run, by zone "npmpro_rl_stream_<id>"`, with the stream's id in the zone name. No CrowdSec scenario reads the stream's lines, so a client over the limit is not banned. See [CrowdSec](CrowdSec-Protection#rate-limiting).

Each limited stream uses 1 MB of shared memory, which holds about 16,000 client addresses. The stream list shows a badge such as **20 conn** for a limited stream, with **dry run** when the dry run is on.
