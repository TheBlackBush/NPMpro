# DNS: Host check

Part of [DNS](DNS).

## Host check

The host check shows where each name of a proxy, redirection or 404 host points and whether it reaches this instance. It only reads. **Check DNS** at the top of a host list checks the hosts on the page shown (in requests of at most 50 hosts and 200 names), and **Check again** on the **DNS** tab of the proxy, redirection and 404 host windows (before Advanced) checks that host. A new host is not checked by itself: save it, then press **Check again** on its **DNS** tab or **Check DNS** in the list. The result shows as a **DNS** badge after the names in the list, with one line per name in its tooltip, and as one line per name on the **DNS** tab with the time of the check. Streams have no names and no check. A wildcard name is **Not checked**.

A host window also checks the host's names by itself, in the background, after a save when the host is new, its names changed, or its DNS records changed (a name ticked, unticked or converted). The save never waits for it (when the save creates or deletes a record, the check waits for that first); the list and the DNS tab show the result when it is ready. Any other save keeps the last result and does not check again.

NPMpro looks up the A and AAAA records of each name (through **DNS servers for checks**, see [How the address is found](DNS-Dynamic-DNS#how-the-address-is-found) and [The check](DNS-Dynamic-DNS#the-check)) and compares them with the public address of this instance, found as for dynamic DNS. A name is in one of these states:

- **Reaches this instance:** every address the name has is the address of this instance (IPv4, and IPv6 when the name has AAAA records).
- **Partly here:** one address family points here and the other does not.
- **Points elsewhere:** the name has addresses and they are not this instance's.
- **No address:** the name has neither an A nor an AAAA record.
- **Unknown:** the check could not decide. The reason is shown: the DNS lookup failed, timed out or got no answer from the server, the public address (or the public IPv6 address) of this instance is not known or not confirmed (two address services disagree), the provider record could not be read, or the check ran out of time. One check ends within 60 seconds, and each DNS lookup within about 6 seconds (two tries of 3 seconds); a name not checked by then is **Unknown** and is checked again the next time.
- **Not checked:** a wildcard name.

A Cloudflare record that is proxied resolves to Cloudflare, not to your address, so DNS alone says **Points elsewhere**. When the name is under a domain of one DNS credential that the user can see, NPMpro reads the record at the provider (see [Dynamic DNS](DNS-Dynamic-DNS#dynamic-dns) for the providers that can read records): for a proxied Cloudflare record it then shows **Reaches this instance** with **Proxied** beside it, and the line says **via record**. If the name has no record of its own, an alias (CNAME) is followed one level (**via alias**), and on Cloudflare and DigitalOcean the wildcard record of the parent name counts (**via wildcard**). Other providers are read only when DNS alone does not already show the name here; Cloudflare is read always. When the provider cannot be read the check goes on with DNS alone and says so. One check reads the provider at most 50 times (a Cloudflare zone is looked up once per check), and stops reading a credential after the provider says it gets too many requests, so a check cannot use up the rate limit that certificate requests and dynamic DNS share; the other names then keep their DNS answer and say that the provider was not asked.

The provider read needs the Certificates manage permission, and the credential must be the only one that covers the name. A user without it gets the DNS-only answer: a name hidden behind a Cloudflare proxy then reads **Points elsewhere**. A user limited to their own items checks only their own hosts and reads only their own credentials. Results are kept in memory and reused for 30 seconds per host (and per kind of user, since the provider read depends on the permission); a change of the host's names, a record NPMpro creates, deletes or takes over for the host, enabling, disabling or deleting the host, a restore or a restart forgets them.
