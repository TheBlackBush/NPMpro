# DNS: Host records

For anyone who wants NPMpro to create and keep up the DNS record of a host's name. The option is off by default and works per name: nothing is written at your DNS provider for a name you did not tick. It is offered for proxy, redirection and 404 hosts, not for streams. Part of [DNS](DNS).

## DNS records for a host

1. Open the host window and go to the **DNS** tab (before Advanced).
2. Tick the **Create record** box of a name.
3. Press **Save**.

The record is an A record with the public IPv4 address of this instance. It is a record of [Dynamic DNS](DNS-Dynamic-DNS#records), so the updater keeps it current when your address changes. It worked when the name shows **Kept updated**.

The tab has one row per name, with its state and, under it, the addresses and how the name was found. **Check again** reads every name again. Each row's menu holds the actions its record allows (Adopt and update, Leave alone, Delete at the provider again, and in the proxy host window Keep updated). Names the host no longer has are listed under the table. API clients send `mode` (`own_record`, `adopt` or `wildcard`) in an entry of `npmpro_dns_records`; see the API docs at `/api/docs`.

### Wildcards and existing records

A name covered by a wildcard record (at the provider, or a wildcard Dynamic DNS record) can keep using the wildcard or get its own record:

- **New host:** **Use the wildcard** is the default and creates nothing. **Own record** creates the name's own A record on Save, and the wildcard stays.
- **Saved host, a name the wildcard serves:** **Convert to own record** creates the name's own record on Save. The wildcard is never touched.
- **Saved host, a name with its own record under a wildcard:** **Convert to wildcard** deletes that record at the provider on Save, so the wildcard answers again. It is offered only for a record NPMpro created: an adopted record is never deleted.

Where a name already holds another record, **Convert to own record** replaces its value with this server's address in the same save, and the record counts as adopted. A name with several values, or a CNAME, cannot be taken over: remove it at the provider first. **Undo** takes a convert back before you save.

### When can I tick a name?

A name can be ticked only when all of this holds. The line of the name says what does not.

- It is a plain name. A wildcard name and a regular expression name get no record; for a wildcard use Dynamic DNS.
- Exactly one saved DNS credential that you can see covers the name (see [Domains](DNS#domains)). Its provider must create and delete address records: Cloudflare, DigitalOcean, Hetzner Cloud, Gandi, OVH, deSEC or Porkbun. Otherwise the line says **No saved credential covers this name** or **More than one credential covers it**.
- The host is enabled.
- A public IPv4 address of this instance is known (see [How the address is found](DNS-Dynamic-DNS#how-the-address-is-found)). Otherwise the line says **No public address found**.
- No other Dynamic DNS record keeps the name. A record you made under Dynamic DNS, or a wildcard record of the zone, shows the name as covered and no second record is made. A record of another host refuses the tick: **Another dynamic DNS record already keeps this name**.
- The provider can be read. Otherwise the line says **The record could not be read at the provider**, or that the provider was not read now (save again later). A save that failed to read ends as **Failed, will try again**.
- This server can be reached from outside (next section).

### Can the world reach this server?

When you tick a name, NPMpro puts a one-time file in the folder nginx serves for certificate challenges and asks for it on the public address of this instance, on port 80 with the name as the host name. Port 443 is tried only when port 80 gets no answer or redirects to https. If the file comes back, the line says **This server answers at** the address and port. If something else answers, it says so (probably your router).

This test runs from inside your network. It shows that the public address leads to this server from inside, not that the world can reach the name, and it can never prove that the name is unreachable. A router that does not send the request back into the network (missing hairpin NAT) makes a working setup look unreachable.

Unless the test reached this server, the box **I checked from outside that ports 80 and 443 reach this server** appears: after something else answered, when nothing answered, for a host that overrides the challenge path (it cannot be tested), and when a reachable result is older than 10 minutes. Until you tick it, or while the test runs, Save is refused and the box says why.

1. Check from outside, for example from a phone on mobile data.
2. Tick the box.
3. Save.

### Save never waits for DNS

A save always keeps the host. The checks that need no provider run at once, and a refusal shows on the name. After the save, a warning names each ticked name that was refused, with the reason, because the window may close.

The work at the provider (reading the name, creating the record) runs after the answer, one job per host at a time. When NPMpro does not know the public address yet, the job looks it up. The name shows **Waiting for the provider**, then **Kept updated** or **Failed, will try again**. When the save also starts a [host check](DNS-Host-check), the check waits for this work.

### Options of a new record

- **Also an AAAA record (IPv6):** shown only when NPMpro found a public IPv6 address. It counts when the name is ticked the first time and does not change a record that exists. To change it, untick the name, save, tick it again and save.
- **Proxied through Cloudflare:** shown only for a Cloudflare credential. It is used once, when the record is created. Changing it later at Cloudflare is not undone by NPMpro.
- **TTL:** a new record gets 300 seconds, or the provider's minimum when that is higher (600 at Porkbun, 3600 at deSEC). An existing record keeps its TTL.

The window shows what will be made before you save, for example **Will create A 203.0.113.7 (TTL 300) at Cloudflare, zone example.com after Save**.

### A record that already exists

NPMpro never overwrites a record it did not create. When the name already has a record:

- It holds the address NPMpro would write: it is adopted at once, nothing is written, and it is kept current.
- It holds something else: the name shows what is there, for example **A 198.51.100.4 already exists here**, and nothing is written. Choose **Adopt and update** to change the record to this server's address and keep it updated (the old value stays in the history), or **Leave alone** to keep it and untick the name. A CNAME or a name with several addresses can only be left alone; remove the record at the provider to adopt.
- A record that appears after you saved, before NPMpro wrote its own, is treated the same way.

### Disable, untick and delete

- **Disabled host:** its records stay at the provider and NPMpro stops updating them. The tab shows **Paused while the host is disabled**; enabling the host resumes them.
- **Untick a name, remove it from the host or delete the host:** a record NPMpro created is deleted at the provider, only the exact address it wrote. A record that holds another value stays. An adopted record, or a name that held another record, is never deleted: NPMpro only stops managing it.
- **A failed delete** keeps an orphan row, **Could not be deleted at the provider**, and the host change still goes through. Press **Delete at the provider again** on the host's **DNS** tab or in Certificates & DNS, Dynamic DNS. If the provider holds another value, that value stays and **Delete at the provider again** will not remove it. Press **Forget** to remove only the row and leave the record at the provider.
- **Tick the name again** on the same host to resume an orphan as a record to create. If the name holds another value by then, you choose **Adopt and update** or **Leave alone**.

### In the Dynamic DNS list

A record made for a host shows **Managed by** the host's name in the Dynamic DNS list. It has **View** and **Open host** instead of Edit, Disable and Delete: change it on the host's **DNS** tab.

## Permissions

| Action | Needs |
|---|---|
| Tick a name, convert a name, or **Adopt and update** | The manage permission of the host's type, Certificates manage and a saved credential you can see |
| Untick a name, or **Leave alone** | The manage permission of the host's type and a record of a credential you can see |
| **Delete at the provider again** and **Forget** | Certificates manage and a credential you can see (not the host's permission) |
| See the public address of this instance on the **DNS** tab | Certificates manage |

A user limited to their own items uses only their own credentials, and the hosts they own or have in their [Allowed Proxy Hosts](Usage-Settings-and-users#allowed-proxy-hosts). A record of a credential they cannot see shows as **Managed by another user**, without the provider's message, and its box cannot be changed. Taking the name off the host, or deleting the host, still deletes a record NPMpro created.
