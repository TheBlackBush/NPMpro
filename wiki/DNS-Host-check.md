# DNS: Host check

For anyone who wants to know whether the names of a host point at this server. The check only reads and changes nothing. Part of [DNS](DNS).

## Check a host

1. In a proxy, redirection or 404 host list, press **Check DNS** to check the hosts on the page shown. Or open a host window, go to the **DNS** tab (before Advanced) and press **Check again**.
2. Read the result: a **DNS** badge after the names in the list (the tooltip has one line per name), and one line per name with the time of the check on the **DNS** tab.

Streams have no names and no check. A wildcard name is **Not checked**.

A save of the host window checks the host in the background when the host is new, its names changed, or its DNS records changed (a name ticked, unticked or converted). The save never waits for it: the list and the **DNS** tab show the result when it is ready, and a check after a record change waits until the record work is done (see [Save never waits for DNS](DNS-Host-records#save-never-waits-for-dns)). Any other save keeps the last result.

## What the result means

NPMpro looks up the A and AAAA records of each name and compares them with the public address of this instance, found as for dynamic DNS (see [How the address is found](DNS-Dynamic-DNS#how-the-address-is-found)). The lookup uses **DNS servers for checks** (see [The check](DNS-Dynamic-DNS#the-check)).

| State | Meaning | What to do |
|---|---|---|
| **Reaches this instance** | Every address the name has is the address of this instance (IPv4, and IPv6 when the name has AAAA records). | Nothing. |
| **Partly here** | One address family points here and the other does not. | Fix or remove the record of the other family. |
| **Points elsewhere** | The name has addresses and they are not this instance's. | Point the record here, or let NPMpro create it ([DNS: Host records](DNS-Host-records)). A proxied Cloudflare record needs the provider read below. |
| **No address** | The name has neither an A nor an AAAA record. | Create the record. |
| **Unknown** | The check could not decide, and the line says why. | Check again. If the public address is not known, see [How the address is found](DNS-Dynamic-DNS#how-the-address-is-found). |
| **Not checked** | A wildcard name. | Nothing. |

The reasons of **Unknown** are: the DNS lookup failed, timed out or got no answer; the public address (or public IPv6 address) of this instance is not known, or two address services disagree; the provider record could not be read; or the check ran out of time. A name not checked in time is checked again the next time.

## Cloudflare and other providers

A proxied Cloudflare record resolves to Cloudflare, not to your address, so DNS alone says **Points elsewhere**. When the name is under a domain of one DNS credential that you can see, NPMpro reads the record at the provider (Cloudflare, DigitalOcean, Hetzner Cloud, Gandi, OVH, deSEC or Porkbun):

- A proxied Cloudflare record then shows **Reaches this instance** with **Proxied** beside it, and the line says **via record**.
- A name with no record of its own follows an alias (CNAME) one level (**via alias**). On Cloudflare and DigitalOcean the wildcard record of the parent name counts (**via wildcard**).
- Cloudflare is always read. Other providers are read only when DNS alone does not already show the name here.
- When the provider cannot be read, or says it gets too many requests, the check goes on with the DNS answer and says so. A check never uses up the rate limit that certificate requests and dynamic DNS share.

The credential must be the only one that covers the name. A user without the Certificates manage permission gets the DNS answer only, so a name behind a Cloudflare proxy reads **Points elsewhere**. A user limited to their own items checks only the hosts they own or have in their Allowed Proxy Hosts, and reads only their own credentials.

A result is reused for a short time. A change of the host's names or records, enabling, disabling or deleting the host, a restore or a restart forgets it.

## Permissions

| Action | Needs |
|---|---|
| Run the check and see the result | The host's view permission |
| Read the record at the provider (proxied Cloudflare, alias, wildcard) | Certificates manage |
