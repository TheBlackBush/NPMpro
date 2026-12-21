## Dynamic DNS

How NPMpro keeps the records of the Dynamic DNS tab (Certificates) pointed at its public address. Nothing is checked until a record is enabled.

A variable set on the container wins over the UI and locks the field (the field shows a lock badge such as "Set by DDNS_PERIOD"). Use the UI for anything not set in the container.

- **Check every**: how often the records are checked, from `1m` to `24h` (for example `5m` or `1h30m`). Default: `5m`. Variable: `DDNS_PERIOD`. A change restarts the timer.
- **Cooldown**: the shortest time between two writes of one record, in the same format. Default: `5m`. Variable: `DDNS_COOLDOWN`.
- **IPv4 address services** and **IPv6 address services**: 2 to 10 `https://` URLs that answer with the public address. A new address is written only when a second service confirms it; an unchanged address is accepted from one. The IPv6 services are asked only while an enabled record needs IPv6. Variables: `DDNS_IPV4_SERVICES`, `DDNS_IPV6_SERVICES` (space separated). A service on this host, on a link-local address (such as cloud metadata), or on a multicast or reserved address is refused; private LAN addresses are allowed.
- **DNS servers for checks**: used only to look up a record's name before the provider is asked (split horizon); the address services and the providers always use the container's resolvers. Empty uses the container's resolvers here too. An IPv4 address, or an IPv6 address in brackets, with an optional port. Variable: `DDNS_RESOLVER` (space separated).

Records are added on the Dynamic DNS tab with a DNS credential of a provider that can update records.

A new record, and one renamed or moved to another credential or zone, is updated at once in the background: it shows Updating, then the result. Another saved change (TTL, record types, target, enabling) is written at once too, unless the record was written within the cooldown: then it waits, and the list shows the next try. After a change of the record types NPMpro learns again who made the record, so a type that was already at the provider never counts as created. During a restore or a database move, or while the public address is unknown, the update waits for the next cycle.

Deleting a record asks **Also delete it at the provider**. The box is ticked when NPMpro created the record, and unticked when the record was already there before or NPMpro cannot tell (older records). It is disabled, with the reason, for providers without a delete call (for example DuckDNS, Namecheap or custom HTTP) and for alias records. Only Cloudflare, DigitalOcean, Hetzner Cloud, Gandi, OVH, deSEC and Porkbun can delete. Only an address NPMpro wrote and that is still there is deleted; a record that holds another value is left at the provider. If the delete fails, the record stays switched off and the list shows the error. When the provider failed, the window and the row's menu offer **Try again** (**Delete at the provider again** in the menu) and **Remove only NPMpro's row**; when the record at the provider holds another value, only **Remove only NPMpro's row**.
