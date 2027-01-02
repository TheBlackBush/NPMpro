# Usage: Hosts

For anyone who adds hosts and access lists. Part of [Usage](Usage).

## Hosts

Domain Names fields suggest your DNS domains and the names already in use; see [DNS](DNS).

- **Proxy hosts** forward a domain to a service (`http`, `https`, `grpc`, `grpcs`, or `path` to serve files or PHP from a folder). The Details tab holds the per-host switches under Options, such as forward authentication (Auth Request, see [Forward authentication](Forward-Authentication)) and Disable Crowdsec Appsec (see [CrowdSec](CrowdSec-Protection#appsec-and-your-hosts)). The Advanced tab holds custom nginx config, which only administrators can change. Custom locations forward sub paths elsewhere. A proxy host or a location can forward to several servers with a balancing method (**Add server** on the Details tab, see [Load balancing](Load-balancing)).
- **Redirection hosts** send visitors of a domain to another address with the HTTP code you choose. Only administrators can put a variable (`$`), such as `$host`, in the target. A saved target stays.
- **404 hosts** answer a domain with a 404 page.
- **Streams** forward TCP or UDP ports (for example a game server or SSH), optionally with TLS from an NPMpro certificate. A new certificate requested from the stream form needs the DNS challenge. A stream can forward to several servers (**Add server** in the stream window, see [Load balancing](Load-balancing#streams)).
- Hosts can be put into groups. Every host type can have a one-line description, shown under the domain names and found by the search, and up to 10 tags. Click a tag, or use the Tags filter, to show the hosts that have all the picked tags.

The meaning of several options differs from nginx-proxy-manager, see [Host options](Host-options). Websockets are always on. The rules for the forward target, the `path` scheme and the stream ports are there too.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/proxy-hosts-dark.png">
  <img alt="The Proxy Hosts list with status, TLS and access list per host" src="images/proxy-hosts-light.png" width="720">
</picture>

When you save a host, NPMpro first checks its certificates, before it requests a new one, so a refused save leaves no unused certificate behind. The TLS certificate cannot be an mTLS CA, the **mTLS Certificate** must be one, and the certificate files must exist.

Then NPMpro tests the nginx config. If the test fails, the host gets a red "Config error" status (click it for the nginx message), and the rest of your hosts keep working. See [Troubleshooting](Troubleshooting#a-host-shows-offline-or-config-error).

A list with more than 10 rows has a paging bar above and below it, with "Rows per page" (10, 25, 50, 75, 100; 25 by default, 10 for the stored backups). The choice is remembered per list in this browser.

## Retry a failed host

A host whose nginx config failed a test shows the red "Config error" status (see [Troubleshooting](Troubleshooting#a-host-shows-offline-or-config-error)). Fix the cause first, then retry the config of the host:

- **Retry config** in the row menu of the host.
- **Retry** in the tooltip of its status.
- **Retry all** on the config errors tile of the dashboard, and in a list filtered by Config error.

A retry only writes the saved config of the host again and tests it with nginx. It changes nothing else: no setting is saved and no certificate is requested.

## Access lists

Access lists combine basic auth users and allow/deny rules for IP addresses or ranges. Each IP rule can have a comment ("Comment (optional)") to remember why it is there. A host or location can use several access lists. They are evaluated top-down in the order shown in the UI, and **Satisfy Any** comes from the first one. The Authorization header reaches the upstream only when every list that has users has **Pass Auth to Upstream** on. To protect only a part of an app, put the list on the host and open single locations, see [Paths and locations](Host-options#paths-and-locations).

The Countries tab allows or blocks visitors by country: a list with country rules shows a badge in the table, and the rules need a GeoIP country database to take effect, see [Security: Geoblocking](Security-Geoblocking#geoblocking).

When you save an access list:

- each username can be used only once ("Authorization Usernames must be unique")
- a rule for `all` can only be the last rule, because nginx stops at the first matching rule and an earlier `allow all` would open the whole list ("An "all" Access Rule can only be the last rule")
- rule rows without an address are left out

A user who sees only created items cannot save or delete an own access list while it is on a proxy host they cannot open (an administrator put it there): ask an administrator to change it or to take it off the host. See [Allowed Proxy Hosts](Usage-Settings-and-users#allowed-proxy-hosts).

With CrowdSec enabled, banned IPs get the ban page before the access list asks for a password, see [CrowdSec](CrowdSec-Protection#access-lists-and-forward-authentication).
