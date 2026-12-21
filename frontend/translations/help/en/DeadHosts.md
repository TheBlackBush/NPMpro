## What is a 404 Host?

A 404 Host is simply a host setup that shows a 404 page.

This can be useful when your domain is listed in search engines and you want
to provide a nicer error page or specifically to tell the search indexers that
the domain pages no longer exist.

Another benefit of having this host is to track the logs for hits to it and
view the referrers.

An optional **Description** (one line) says what the host is for; it shows under the domain names in the list. **Tags** (up to 10) label the host; click one in the list to filter by it.

**Page** (404) chooses what visitors see: **Global setting** (the 404 page of Settings, Landing pages), the **Not found page**, or a **Custom page** for this host only (paste or upload one HTML file).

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

### Rate limit

On the **Advanced** tab. The **Rate limit** card starts closed and shows a summary: **Off**, or **On** with the rate and burst, the status and **dry run**. The switch in its title turns the limit on (every client IP gets its own limit, and requests over it get an error) and opens the card. It is off until you turn it on.

- **Rate** and **Burst**: how many requests per second or per minute one client may send, and how many extra requests above that it may send at once. **Preset** fills in common values.
- **Excess requests**: **Serve at once**, **Delay all** (slows every request above the rate down to the rate) or **Delay after** (the first N requests above the rate are served at once and the later ones are slowed down; N is the delay number, from 1 to the burst minus 1). Requests beyond the burst are refused.
- **Status**: refused requests get 429 Too Many Requests or 503 Service Unavailable.
- **Exclusions** are never limited; private addresses are not limited unless you tick **Also limit private addresses**.
- **Count and log only** counts and logs but refuses nothing, and never leads to a CrowdSec ban.

**Excess requests**, **Status**, **Count and log only**, **Exclusions** and **Also limit private addresses** are under **More options**.

Behind another proxy, set **Trusted proxy IPs** (Settings, Network) first, or every visitor shares the proxy's address. More in the wiki: Rate limiting and CrowdSec.
