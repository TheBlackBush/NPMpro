## What is a Proxy Host?

A Proxy Host is the front door of a web service. Visitors open your domain in NPMpro, and NPMpro forwards the request to the service behind it. It can also add TLS (HTTPS) for services that have none of their own. Proxy Hosts are the most common use of NPMpro.

Use **Clone** in the host's menu to copy a host into a new Add window. The copy starts without the domain names, because a domain can belong to only one enabled host.

### Details

- **Domain Names**: the names visitors use. Required. For a new certificate, wildcards (`*.example.com`) need the DNS challenge. The field suggests the domains of your DNS credentials and the names already in use. Any other name can still be typed.
- **Description**: optional, one line (up to 255 characters) that says what the host is for. It shows under the domain names in the list and the search finds it.
- **Scheme**: how NPMpro talks to the service: `http://`, `https://`, `grpc://`, `grpcs://`, `path` (serve files or PHP from a folder) or `empty` (no upstream). Default `http://`. A scheme change turns off options that do not fit it.
- **Forward Hostname / IP / Path**: the address of the service. You can add a sub path, for example `127.0.0.1/path`. With `path`, enter a folder instead. Mount your files under `/var/www`; only administrators can use a folder outside it. A name starting with `cu_` points to your own nginx upstream block (see Load balancing in the wiki).
- **Forward Port**: optional. With `path` it is the PHP version.
- **Group**: a free label that keeps long lists tidy.
- **Tags**: up to 10 labels, for example "Production" or "home lab". Type a tag and press Enter; the tags already used on any host are suggested. Click a tag in the list to show only hosts with that tag.
- **Options** (all off by default):
  - **Send noindex header and block some bot user agents**: asks search engines not to index the site and blocks some crawlers.
  - **Disable Crowdsec Appsec**: turns CrowdSec AppSec off for this host only. It has an effect only if AppSec is set up.
  - **Disable bot detection**: turns off only CrowdSec's bot detection, for hosts that apps connect to. The other AppSec checks stay on. It needs a small rule in CrowdSec; while the rule is missing, the switch is greyed out for administrators, with a link to the steps. Each custom location has its own switch.
  - **Disable Request Buffering**: for http and https upstreams. Keep buffering on unless you upload big files over a fast, stable link. Turning request buffering off also turns off AppSec.
  - **Enable compression by upstream**: lets the service compress its own answers. Keep it off unless the service needs it. Not for `path` and `empty`.
  - **Enable fancyindex**: shows a file listing when a folder has no index file. Only for `path`.
- **Response buffering**: how the answers of the service reach the client, for http and https upstreams. **On (auto)** (default) fits most services. **RAM only** never writes answers to disk. **Off** passes them on as they arrive, for live streams and server-sent events. With **(auto)** the service can switch it for one answer with the `X-Accel-Buffering` header; **(forced)** ignores that header. Each custom location has its own choice.
- **X-Frame-Options**: `SAMEORIGIN` (default), `DENY`, `none` (removes the header) or `upstream` (keeps what the service sends).
- **Auth Request**: puts a login or bot check in front of the host (Anubis, Tinyauth, OAuth2 Proxy, VoidAuth, Authelia, Authentik). Default `none`. **Auth Request Upstream** is optional; empty uses the default from Settings, Forward authentication.
- **Global Access Lists**: **Publicly Accessible** (default, no login) or **Custom**, one or more Access Lists.

Websockets are always on.

### DNS

- **On the Details tab**: a **DNS** line sums up the names: how many reach this instance, point elsewhere or have no address, and how many are not checked yet. **Open the DNS tab** goes to the tab.
- **DNS tab**: one row per domain name with its state (an icon and a word) and, when the host has one, the record NPMpro keeps for it. A new host must be saved before its names can be checked.
- **Check again**: reads the DNS of the names again and shows when they were last checked. The check only reads; it changes nothing.
- **Create record**: users who may manage DNS records can tick a name. Save then creates its record at the DNS provider, and the row says what it will create. If NPMpro cannot confirm that this server answers, you confirm that ports 80 and 443 reach it.
- **Row menu** (the three dots): **Keep updated** (opens the Dynamic DNS record window for the name), **Adopt and update**, **Leave alone** and **Delete at the provider again**, where they apply to the name's record.
- **Names this host no longer has**: records of names that were removed from the host, with the same actions.

NPMpro checks the host's names in the background after a save when the host is new, its names changed, or its DNS records changed (a name ticked, unticked or converted); the list and this tab show the result when it is ready. Any other save does not check again.

A name covered by a wildcard (for example `*.example.com`) can use the wildcard or get its own record. In a new host choose **Use the wildcard** (the default: nothing is created) or **Own record**. In a saved host, **Convert to own record** creates the name's own record when you save; the wildcard stays. **Convert to wildcard** deletes the own record NPMpro created when you save, so the wildcard answers again; an adopted record is never deleted, so it has no Convert to wildcard. Where a name already holds another record, **Convert to own record** takes it over in the same save and writes this server's address. Where the name holds several values or a CNAME, remove them at the provider first. **Undo** takes a convert back before you save.

Nothing changes at the provider unless a name is ticked.

### Custom Locations

A location sends one path of the host (for example `/api/`) to a different service. Each has **Enabled**, a path with an optional match type (`=`, `~`, `~*`, `^~` or `@`), its own scheme, host, port, options, Auth Request and access lists. Its access list can be **Global**, which uses the host's lists. It does not inherit the host's Auth Request. Add a trailing slash to a path unless you want prefix matching. Administrators can add custom nginx config per location with the gear button.

### Load balancing

**Add server** below the forward row sends a host (or a custom location) to more than one server. The **Method** select appears from two servers:

- **Round robin**: the servers take turns (default).
- **Least connections**: the next request goes to the server with the fewest open connections. Good for long requests and websockets.
- **IP hash**: the same client address always reaches the same server. Good for apps that keep sessions on one server.
- **Hash**: the same, but on the client address, the request URI or the host name.
- **Random (two choices)**: picks two servers at random and uses the one with fewer connections.

Each server has the options **Weight** (a bigger weight gets more requests), **Max fails** and **Fail timeout**, **Backup** (gets requests only when the other servers are unavailable) and **Down** (gets no requests). Backup is refused with IP hash, hash and random.

Servers are taken out after failed requests (max fails within the fail timeout) and come back after the fail timeout. NPMpro sends no health checks.

Every server uses the host's scheme and path. Extra servers are not possible for the `path` or `empty` scheme, or for a `cu_` or variable (`$`) forward host. While request buffering is off (**Disable Request Buffering**), a request body cannot be retried on another server. A custom `cu_` upstream stays possible for advanced setups (see Load balancing in the wiki).

### TLS

- **TLS Certificate**: None, Request a new Certificate, or an existing one. The options below need a certificate.
- **mTLS Certificate**: a client certificate authority. **Make mTLS Optional** lets visitors without a certificate in. **mTLS bypass Auth Request** lets visitors with a valid one skip the Auth Request.
- **Force HTTPS** redirects HTTP to HTTPS. **HTTP/3 Support** allows HTTP/3 (QUIC).
- **HSTS Enabled (2 Years)**: needs Force HTTPS. **HSTS Subdomains+Preload** needs HSTS.
- For a new certificate: **Reuse Key (not recommended)** and **Use DNS Challenge**, with provider, credential and propagation seconds.

### Pages

**Maintenance mode** shows the maintenance page (503) to every visitor of this host, except Let's Encrypt's checks; turn it off to bring the site back. **Page not found** (404), **Upstream error** (502, 503, 504) and **Maintenance** (503) choose what visitors see: **Global setting** (the page of Settings, Landing pages), that page's NPMpro version (**Not found page**, **Site unavailable page**, **Maintenance page**), a **Custom page** for this host only (paste or upload one HTML file), or the site's own answer. "The upstream's own error" leaves an API's JSON errors as they are. A 401 or 403 from the upstream itself always passes through.

### Advanced

Custom nginx config for the whole host (server block) and for the main location `location /`. Only administrators can change it.

### Rate limit

On the **Advanced** tab. The **Rate limit** card starts closed and shows a summary: **Off**, or **On** with the rate and burst, the status and **dry run**. The switch in its title turns the limit on (every client IP gets its own limit, and requests over it get an error) and opens the card. The limit is off until you turn it on.

- **Preset**: Strict, Normal, Relaxed or API fill in the rate, burst and excess handling. Changing a value by hand switches the preset to Custom.
- **Rate**: how many requests per second or per minute one client may send.
- **Burst**: extra requests above the rate that a client may send at once (0 to 10000). Requests beyond the burst are refused.
- **Preset**, **Rate** and **Burst** come first. **More options** holds the rest and shows what it holds on its line; it opens by itself when one of its values is not at its default (the **API** preset sets **Delay after**) and when a save is refused because of one of them.
- **Excess requests**: what happens to requests inside the burst. **Serve at once** serves them immediately. **Delay all** slows every request above the rate down to the rate. **Delay after** serves the first N requests above the rate at once and slows the later ones down; N is the delay number, from 1 to the burst minus 1.
- **Status**: refused requests get 429 Too Many Requests or 503 Service Unavailable. With 503 visitors see the host's upstream error page when one is set.
- **Exclusions**: IP addresses or CIDR ranges (one per line, at most 100) that are never limited.
- **Also limit private addresses**: off by default, so private and local addresses are never limited, like country rules.
- **Count and log only** (dry run): counts and logs but refuses nothing, so you can try a limit first. Dry-run lines never lead to a CrowdSec ban.

Behind another proxy, set **Trusted proxy IPs** (Settings, Network) first. Otherwise every visitor shares the proxy's address and one limit hits all.

Each custom location has a **Limit** choice: **Host's limit**, **Own limit** (its own rate, burst and the rest) or **No limit**. Turn on the host's limit first to set a location's limit. A location's own **Excess requests** is under its **More options**.

CrowdSec can ban clients that keep hitting a limit (scenario nginx-req-limit-exceeded): add the nginx error log to its acquisition. More in the wiki: Rate limiting and CrowdSec.
