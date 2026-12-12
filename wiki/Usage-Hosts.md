# Usage: Hosts

Part of [Usage](Usage).

## Hosts

Domain Names fields suggest your DNS domains and the names already in use; see [DNS](DNS).

- **Proxy hosts** forward a domain to a service (`http`, `https`, `grpc`, `grpcs`, or `path` to serve files or PHP from a folder). The Details tab holds the per-host switches under Options, such as forward authentication (Auth Request, see [Forward authentication](Forward-Authentication)), Disable Crowdsec Appsec (see [CrowdSec](CrowdSec-Protection#appsec-and-your-hosts)) and the buffering switches; the Advanced tab holds custom nginx config (only administrators can set or change it, other users see it read-only). Custom locations forward sub paths elsewhere. A proxy host or a location can forward to several servers with a balancing method (Add server on the Details tab, see [Load balancing](Load-balancing)). With `path`, users who are not administrators can only serve files from inside `/var/www`.
- **Redirection hosts** send visitors of a domain to another address with the HTTP code you choose.
- **404 hosts** answer a domain with a 404 page.
- **Streams** forward TCP or UDP ports (for example a game server or SSH), optionally with TLS from an NPMpro certificate. A new certificate requested from the stream form needs the DNS challenge. nginx only sends PROXY protocol v2 over UDP, so when UDP forwarding is on the form switches PROXY protocol v1 to v2, and a stream with both TCP and UDP then sends v2 on the TCP side as well. The incoming port is a port or a range of at most 1000 ports, and the ports NPMpro listens on (80, 443 and 81 by default) cannot be used by a stream. A stream can forward to several servers with a balancing method (Add server in the stream window, see [Load balancing](Load-balancing#streams)).
- Hosts can be put into groups to keep long lists tidy. Proxy, redirection and 404 hosts (and streams, as before) can have a one-line description, shown under the domain names in the list and found by the search. Every host type can also carry up to 10 tags (a tag has 1 to 32 letters, digits, spaces, "-", "_" or "."; "Prod" and "prod" are one tag). Click a tag in a list, or use the Tags filter, to show only the hosts that have all the picked tags; the search finds tags too.

The meaning of several options differs from nginx-proxy-manager, see [Comments on some buttons](Host-options). Websockets are always on.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/proxy-hosts-dark.png">
  <img alt="The Proxy Hosts list with status, TLS and access list per host" src="images/proxy-hosts-light.png" width="720">
</picture>

When you save a host, NPMpro first checks its certificates: the TLS certificate cannot be an mTLS CA ("An mTLS certificate can not be used as the SSL certificate"), the **mTLS Certificate** must be an mTLS CA certificate, and the certificate files must exist ("The certificate files are missing"). These checks run before a new certificate is requested, so a refused save leaves no unused certificate behind.

When NPMpro saves a host it tests the nginx config. If the test fails, the host gets a red "Config error" status (click it for the nginx message), and the rest of your hosts keep working. See [Troubleshooting](Troubleshooting#a-host-shows-offline-or-config-error).

Every host row has an edit button (a view button for users who may only view) next to the menu with the other actions.

A host list, Certificates, Access Lists, the stored backups and the Audit Logs show a bar above and below the list when it has more than 10 rows: "Showing x to y of z", a "Rows per page" choice (10, 25, 50, 75, 100) and the page buttons. The default is 25 rows per page, and 10 for the stored backups. The choice is remembered for each list in this browser. A search, a filter or a new sort goes back to page 1.

## Retry a failed host

A host whose nginx config failed a test shows the red "Config error" status (see [Troubleshooting](Troubleshooting#a-host-shows-offline-or-config-error)). Fix the cause first, then retry the config of the host:

- **Retry config** in the row menu of the host.
- **Retry** in the tooltip of its status.
- **Retry all** on the config errors tile of the dashboard, and in a list filtered by Config error.

A retry only writes the saved config of the host again and tests it with nginx. It changes nothing else: no setting is saved and no certificate is requested.

## Access lists

Access lists combine basic auth users and allow/deny rules for IP addresses or ranges. A host or location can use several access lists; they are evaluated top-down in the order shown in the UI, and "Satisfy Any" and "Pass Auth to Upstream" only apply when set on the first one. Each IP rule can have a comment ("Comment (optional)") to remember why it is there. The Countries tab allows or blocks visitors by country: a list with country rules shows a badge in the table, and the rules need a GeoIP country database to take effect, see [Security](Security-Geoblocking#geoblocking). See [Host options](Host-options#access-lists).

When you save an access list:

- each username can be used only once ("Authorization Usernames must be unique")
- a rule for `all` can only be the last rule, because nginx stops at the first matching rule and an earlier `allow all` would open the whole list ("An "all" Access Rule can only be the last rule")
- rule rows without an address are left out

With CrowdSec enabled, banned IPs get the ban page before the access list asks for a password, see [CrowdSec](CrowdSec-Protection#access-lists-and-forward-authentication).
