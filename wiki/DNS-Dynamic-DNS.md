# DNS: Dynamic DNS

For anyone whose home or office connection has a changing public IP and wants a DNS name to follow it. Part of [DNS](DNS).

A dynamic DNS record keeps a name pointed at this instance. Records live in the Dynamic DNS tab of Certificates & DNS. Settings, Dynamic DNS holds the settings of the updater. Which providers support records is in [DNS providers](DNS-providers).

## Records

To add a record, press **Add record** in the Dynamic DNS tab and choose the provider. A record uses one of your saved DNS credentials; Namecheap, No-IP, Dynu and Custom HTTP take their details in the record itself (see [Providers](#providers)).

A record has a full name (`home.example.com`), a credential, a zone (taken from the domains of the credential, or typed), an optional TTL and an **Enabled** switch. An empty TTL keeps the provider's value; the smallest TTL a provider takes is:

| Provider | Smallest TTL (seconds) |
|---|---|
| DigitalOcean | 30 |
| Cloudflare, Hetzner Cloud | 60 |
| Gandi | 300 |
| Porkbun | 600 |
| deSEC | 3600 |

OVH sets no minimum of its own (30, the lowest any record takes), DuckDNS and the providers without zones take no TTL, and the largest TTL is 86400.

There are two kinds of record:

- **Address (A, AAAA):** follows the public IP. The IP version is IPv4, IPv6 or both; IPv6 is off unless a record asks for it. An optional IPv6 suffix replaces the last 64 bits of the detected address, for a stable address of one host.
- **Alias (CNAME):** points the name at a fixed target name and follows no address. A usual pairing: an address record `home.example.com` and an alias `*.example.com` pointing to it.

Rules the updater follows:

- **Wildcards:** a wildcard name (`*.example.com`) works only on Cloudflare and DigitalOcean. Other providers refuse it when you save.
- **Aliases:** OVH, deSEC, Porkbun, DuckDNS and the providers that take no credential refuse an alias.
- **Missing record:** it is created at the provider.
- **Cloudflare proxy:** the proxied setting is never changed. A new record is not proxied, and an existing one keeps what it has.
- **Conflicts:** a name with more than one value at the provider is never touched and the record is **Failed**. A name that has a record of the other type (an address where an alias is wanted, or the reverse) is saved, and its first check marks it **Failed** and names the record in the way. Nothing is written until you remove that record or change the kind.

A save updates the record at once in the background (**Updating**, then **Up to date**, **Updated** or **Failed** with the provider's message). A new record, or one whose name, credential or zone changed, skips the [cooldown](#the-check); another change waits for it when the record was written within the cooldown.

If a record stays **Pending**, it has not had its first check. Look at the **Public IP** card of the tab:

- **Paused:** a restore, merge or database move is running. Checks resume when it ends.
- **Failed**, or **Not found yet** beside IPv4 or IPv6: NPMpro found no public address. Check that the container reaches the address services over `https://` (see [How the address is found](#how-the-address-is-found)), then press **Check now**. **Update now** in the record's row menu shows the reason.

## Providers

Cloudflare, DigitalOcean, Hetzner Cloud and Gandi need only their saved credential. The others:

- **OVH:** an OVH credential and the zone you type or pick. The zone apex is refused. OVH applies a change only after a zone refresh, so NPMpro asks for one after every write; if that fails, the update counts as failed and the next check refreshes first.
- **deSEC and Porkbun:** a credential of that provider.
- **DuckDNS:** a DuckDNS credential; the token is on your account page at duckdns.org. The name is one subdomain of `duckdns.org` (`home.duckdns.org`) and the zone is fixed. Any answer but `OK` is a failure.
- **Namecheap (preset):** no credential. Choose **Namecheap**, enter the **Domain** and the **Dynamic DNS password** of that domain (Advanced DNS tab). Create the host first as an A + Dynamic DNS record there. IPv4 only.
- **No-IP (preset):** no credential. Enter the **User name** (its e-mail address) and **Password** of the account. The host name must belong to the account. A record of IPv6 alone is not offered.
- **Dynu (preset):** no credential. Enter the **User name** and the IP update **Password** (set in the Dynu control panel). The host must belong to the account.
- **Custom HTTP:** any other service that updates a name with one web request. Only administrators can add, see or change such a record. Enter the **Update URL** (`https://` only), the **Method** (GET, or POST without a body) and, optionally, **Answer must contain** (empty accepts any 2xx answer). The placeholders `{ip}`, `{ipv4}`, `{ipv6}` and `{name}` may stand in the path and the query, never in the host part; each is filled URL-encoded. A record with both IP versions makes one call; an unused version leaves its placeholder empty. The host of the URL may not be this host, a link-local or a reserved address.

DuckDNS, the presets and Custom HTTP take no TTL, wildcard or alias record, and none of them can read a record: NPMpro calls the service whenever the address in DNS differs from the wanted one.

Preset passwords and the custom URL are stored encrypted and never shown again (editing shows **Saved. Leave empty to keep it.**), and never appear in the status, history, log or an error message. A preset password needs at least 4 characters.

When a provider asks NPMpro to wait, it waits at least that long (No-IP 30 minutes and Dynu 10 minutes after a 911 answer). When Namecheap, No-IP or Dynu refuse the account (a wrong password, an unknown host, a blocked client), NPMpro stops: the record shows the error and gets no more automatic tries, not even from **Check now**. Save it with a change, disable and enable it again, or press **Update now**.

## Keep updated

The tab suggests names of your proxy, redirection and 404 hosts that have no record yet and sit under a domain of a credential whose provider can update records (not DuckDNS, the presets or Custom HTTP). Wildcard names are not suggested, and at most 100 are listed.

- **Review** lists them; **Keep updated** on a name opens the record window filled in.
- **Keep all updated** at the bottom of the list (of the search result while you search) adds a record for every listed name in one step. You choose IPv4, IPv6 or both (only what every provider supports). Records are enabled with the provider's default TTL. A name that fails is listed with the reason; the others are still added.
- The proxy host window shows **Keep updated** beside such a name too (Certificates manage).

## How the address is found

NPMpro asks public echo services over `https://` in turn until one answers with a single public address. Private, CGNAT, link-local and other reserved addresses are never used. A changed address is accepted only when a second service agrees, otherwise nothing is written. The services are the defaults of `DDNS_IPV4_SERVICES` and `DDNS_IPV6_SERVICES` ([Settings table](Configuration-Settings-table)) or your own list (`https://`, see [Security](Security-Feature-notes#outbound-connections-you-set)). IPv6 services are asked only while an enabled address record needs IPv6.

## The check

A check runs one minute after start and then every period (default 5 minutes). For each enabled record NPMpro looks up the name in DNS first. When the answer already is the wanted address, nothing more happens. Only when it differs (or there is none) NPMpro asks the provider's API, and it writes only when the record there really differs. A proxied Cloudflare record and an alias always go to the provider.

For DuckDNS, the presets and Custom HTTP the DNS answer is the only reading. NPMpro writes when the wanted address differs from the one it last wrote, and at most once a day when only the DNS answer differs (the record then shows a note that the check still answers an old address).

If your network's DNS server answers with a LAN address for your own names (split horizon), set **DNS servers for checks** in Settings, Dynamic DNS (`DDNS_RESOLVER`) to a public resolver.

- **Cooldown** (default 5 minutes): the least time between two writes of one record, so a flapping address cannot hammer the provider.
- **Backoff:** after a failed check the wait doubles with each failure, from one period up to 6 hours. A success resets it.
- **Update now** (row menu) runs one record at once, ignoring the backoff but not the cooldown. **Check now** (status card) runs all records.
- **Pause:** checks stop while a backup is restored or merged or the database is moved, and run again afterwards. The status card shows Paused, and Update now and Check now are refused.

## History and states

**History** in the row menu lists the changes of a record (created, changed with old and new value, failed, recovered) with the time. It is deleted with the record.

- **Pending:** waiting for its first check.
- **Updating:** after a save or while **Update now** runs.
- **Up to date:** the record at the provider is what it should be (with the age of the last check).
- **Updated:** changed at the provider within the last 24 hours.
- **Failed:** the last check failed; the message says why, and the next try is shown.
- **Disabled:** not kept up to date.

## Deleting a record

Delete asks whether to **also delete it at the provider**. The box is ticked when NPMpro created the record, and unticked when the record was already at the provider or NPMpro cannot tell. NPMpro deletes only the A and AAAA values it last wrote; a record whose value changed at the provider stays, and one already gone counts as deleted.

Only Cloudflare, DigitalOcean, Hetzner Cloud, Gandi, OVH, deSEC and Porkbun can delete at the provider. For every other provider, and for alias records, the box is disabled with the reason.

If the delete at the provider fails, the record stays, switched off, and its row shows **Failed** with the provider's error. Choose **Try again** (**Delete at the provider again** in the menu) or **Remove only NPMpro's row**. When the provider holds another value, only **Remove only NPMpro's row** is offered.

## Permissions

| Action | Needs |
|---|---|
| See records and their history | Certificates view |
| Add, change, **Update now**, **Check now**, delete | Certificates manage |
| Add, see or change a Custom HTTP record | An administrator |

A user limited to their own items sees only the records of their own credentials.
