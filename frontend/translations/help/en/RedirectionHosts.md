## What is a Redirection Host?

A Redirection Host sends visitors of one domain to another address. Use it when a site changes domains and old links should keep working, or to send `www` to the main name.

Use **Clone** in the host's menu to copy a host into a new Add window. The copy starts without the domain names, because a domain can belong to only one enabled host.

### Details

- **Domain Names**: the names that are redirected. Required. Wildcards are allowed for a new certificate only with the DNS challenge. The field suggests the domains of your DNS credentials and the names already in use. Any other name can still be typed.
- **Description**: optional, one line (up to 255 characters) that says what the host is for. It shows under the domain names in the list and the search finds it.
- **Scheme**: the scheme of the target. "keep (same as the request)" is the default and keeps `http` or `https` from the visit. Or choose `http` or `https`.
- **Forward Domain**: the domain visitors are sent to, for example `example.com`. Required.
- **HTTP Code**: the answer code. Default 301 Moved permanently. Other choices: 302 Moved temporarily, 303 See other, 307 Temporary redirect and 308 Permanent redirect. Use 301 or 308 when the move is for good; browsers and search engines remember them.
- **Group**: a free label that keeps long lists tidy. Pick one in use or type a new name.
- **Tags**: up to 10 labels, for example "Production" or "home lab". Type a tag and press Enter; the tags already used on any host are suggested. Click a tag in the list to show only hosts with that tag.
- **Preserve Path** (off by default): adds the original path and query to the target. With it, `old.example/a?b=1` goes to `new.example/a?b=1`. Without it, every visitor lands on the start of the target.

### DNS

- **On the Details tab**: a **DNS** line sums up the names: how many reach this instance, point elsewhere or have no address, and how many are not checked yet. **Open the DNS tab** goes to the tab.
- **DNS tab**: one row per domain name with its state (an icon and a word) and, when the host has one, the record NPMpro keeps for it. A new host must be saved before its names can be checked.
- **Check again**: reads the DNS of the names again and shows when they were last checked. The check only reads; it changes nothing.
- **Create record**: users who may manage DNS records can tick a name. Save then creates its record at the DNS provider, and the row says what it will create. If NPMpro cannot confirm that this server answers, you confirm that ports 80 and 443 reach it.
- **Row menu** (the three dots): **Adopt and update**, **Leave alone** and **Delete at the provider again**, where they apply to the name's record.
- **Names this host no longer has**: records of names that were removed from the host, with the same actions.

NPMpro checks the host's names in the background after a save when the host is new, its names changed, or its DNS records changed (a name ticked, unticked or converted); the list and this tab show the result when it is ready. Any other save does not check again.

A name covered by a wildcard (for example `*.example.com`) can use the wildcard or get its own record. In a new host choose **Use the wildcard** (the default: nothing is created) or **Own record**. In a saved host, **Convert to own record** creates the name's own record when you save; the wildcard stays. **Convert to wildcard** deletes the own record NPMpro created when you save, so the wildcard answers again; an adopted record is never deleted, so it has no Convert to wildcard. Where a name already holds another record, **Convert to own record** takes it over in the same save and writes this server's address. Where the name holds several values or a CNAME, remove them at the provider first. **Undo** takes a convert back before you save.

Nothing changes at the provider unless a name is ticked.

### TLS

- **TLS Certificate**: None, Request a new Certificate, or an existing one. The options below need a certificate.
- **mTLS Certificate**: a client certificate authority. **Make mTLS Optional** lets visitors without a client certificate in.
- **Force HTTPS**: redirects HTTP to HTTPS first.
- **HTTP/3 Support**: allows HTTP/3 (QUIC).
- **HSTS Enabled (2 Years)**: needs Force HTTPS. **HSTS Subdomains+Preload** needs HSTS.
- For a new certificate: **Reuse Key (not recommended)** and **Use DNS Challenge**, with provider, credential and propagation seconds.

All TLS options are off by default.

### Advanced

Custom nginx config added inside the host's server block. Only administrators can change it; other users see it read-only.

### Rate limit

On the **Advanced** tab. The **Rate limit** card starts closed and shows a summary: **Off**, or **On** with the rate and burst, the status and **dry run**. The switch in its title turns the limit on (every client IP gets its own limit, and requests over it get an error) and opens the card. It is off until you turn it on.

- **Rate** and **Burst**: how many requests per second or per minute one client may send, and how many extra requests above that it may send at once. **Preset** fills in common values.
- **Excess requests**: **Serve at once**, **Delay all** (slows every request above the rate down to the rate) or **Delay after** (the first N requests above the rate are served at once and the later ones are slowed down; N is the delay number, from 1 to the burst minus 1). Requests beyond the burst are refused.
- **Status**: refused requests get 429 Too Many Requests or 503 Service Unavailable.
- **Exclusions** are never limited; private addresses are not limited unless you tick **Also limit private addresses**.
- **Count and log only** counts and logs but refuses nothing, and never leads to a CrowdSec ban.

**Excess requests**, **Status**, **Count and log only**, **Exclusions** and **Also limit private addresses** are under **More options**.

Behind another proxy, set **Trusted proxy IPs** (Settings, Network) first, or every visitor shares the proxy's address. More in the wiki: Rate limiting and CrowdSec.
