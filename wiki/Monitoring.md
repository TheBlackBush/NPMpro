# Monitoring

Administrators use the Monitoring page to see how much traffic the hosts get, which IPs CrowdSec has banned and what the logs say right now. It is read-only. A short monitoring row on the dashboard shows the same figures for today.

| I want to... | Page |
| --- | --- |
| Count requests, bytes and visitors per host | [Traffic](#traffic) |
| Leave your own network out of the numbers | [Hide local traffic](#hide-local-traffic) |
| See countries and networks on the map | [GeoIP](#geoip) |
| See the active CrowdSec bans | [CrowdSec tab](#crowdsec-tab) |
| Read a web log report | [GoAccess](#goaccess) |
| Follow a log line by line | [Live log](Monitoring-Live-log) |
| Read a log stream from a script | [Live log API](Monitoring-Live-log-API) |
| Know which events NPMpro records | [Notifications: Webhooks](Notifications-Webhooks#events) |
| See what is stored about visitors | [Privacy](Privacy) |

## Traffic

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/monitoring-traffic-dark.png">
  <img alt="The Traffic tab with request totals, error rate and a requests chart" src="images/monitoring-traffic-light.png" width="720">
</picture>

Traffic statistics are off by default. To turn them on:

1. Open Settings, Logs & monitoring (`/settings/monitoring`).
2. Switch on traffic statistics and save. NPMpro starts reading the nginx access log and counts requests, bytes sent and status classes per host. No restart is needed.
3. Open the Traffic tab (`/monitoring/traffic`).

Only this setting or `TRAFFIC_STATS=true` turns the statistics on. Write log files (`LOGROTATE`) and GoAccess keep the access log on disk but do not start the statistics.

- **Switching off:** nothing new is stored. The stored statistics stay until they age out. To remove them at once, tick "Also delete the stored statistics" in the dialog that opens when you save the switch-off: it deletes all counts, top lists, visitor IPs and visitor hashes.
- **Retention:** counts are stored per minute for the last 24 hours and per hour for the retention period (30 days by default, 7 to 365).
- **Other hosts:** requests for names that are not one of your hosts (the default site, requests by IP, random names, trailing wildcard or regex names) are grouped as "Other hosts".
- **Not counted:** requests to the admin UI port (`NPM_PORT`, also behind a remapped Docker port), which includes the container health check.
- **Local network:** private, loopback and link-local client addresses count as Local network. Tailscale addresses (`100.64.0.0/10`, which some internet providers use for carrier-grade NAT, and `fd7a:115c:a1e0::/48`) count as Tailscale / CGNAT. Both can be [hidden](#hide-local-traffic). If many outside visitors show up as Local network, a local proxy (the Docker userland proxy, a tunnel) hides their addresses: see [The logs show the wrong client IPs](Troubleshooting#the-logs-show-the-wrong-client-ips).
- **Top hosts:** a row groups one host with all its domain names and links to the page filtered to that host. Every top list shows at most 10 rows.
- **Show visitor IPs** (off by default) additionally stores the top visitor IPs. Turning it off deletes all stored IPs.
- **Count unique visitors** (off by default) shows how many different visitors each host has per day and for the selected range, without storing any IP. A visitor counts once per host and UTC day (IPv6 addresses per /64 network). A range starts at the beginning of its first UTC day, so 24 hours can cover two days, and the 1 hour range shows the current UTC day. A host that reaches the visitor limit on a day (100000 by default, 1000 to 1000000) shows "100000+". Turning it off deletes all stored hashes. How the hash is made and what it protects: [Privacy](Privacy#visitor-hashes).

The menu entry is there for every administrator, because the Live log tab always has the backend log. `/monitoring` opens the Traffic tab while traffic statistics are on or the CrowdSec bouncer is configured, else the Live log tab. The dashboard row follows the same rule.

## Hide local traffic

Requests from your own network can make up most of the numbers. Two switches under Settings, Logs & monitoring, Local traffic leave them out, both off by default:

- **Hide local network traffic** (`TRAFFIC_HIDE_LOCAL`): private, loopback and link-local addresses.
- **Also hide Tailscale traffic** (`TRAFFIC_HIDE_TAILSCALE`): `100.64.0.0/10` and `fd7a:115c:a1e0::/48`. It works only together with the first switch. Some internet providers and other VPNs use `100.64.0.0/10` too, so real visitors can be hidden. A Tailscale device that reaches NPMpro through a subnet router has the address of that router and counts as local.

This changes only what the pages show. Everything is still logged and counted, and blocking and rate limits stay as they are. After you switch it off, the hidden requests are back, also the ones counted in the meantime. A save applies at once, without an nginx reload. With traffic statistics off, the switches still work for the Live log.

| Place | What is left out |
| --- | --- |
| Traffic tab | Hidden requests in the totals, chart, error rate, hosts, unique visitors, countries, map, top IPs and recent requests |
| Dashboard | Hidden requests in today's requests, chart, error rate and visitors |
| [Live log](Monitoring-Live-log) | Lines of hidden clients in the access, stream, error and TLS logs; lines without a client address stay. A checkbox in the toolbar shows them again in that view |
| CrowdSec tab, bans on the dashboard | Nothing: a blocked device of your own network stays visible |
| Backend log, log files, GoAccess | Nothing |

The API and the MCP tools answer with the same numbers as the pages. The Traffic tab says how many requests are hidden.

- **Older numbers:** NPMpro counts local requests apart only from the update that added these switches. Older totals, the chart, the error rate, hosts and unique visitors still include them; countries, the map and top IPs do not. The Traffic tab shows the date of the change until the range no longer reaches back that far. Unique visitors are counted per UTC day, so local visitors who came before the update stay in the count for that day. Older Tailscale requests are listed as Local network.
- **Settings backups:** a backup from before these switches does not know them, so both are off after a **Replace** restore of its settings, or a merge with **Take the backup's** for the monitoring settings.
- **Everything is hidden:** if no request is left although you expect visitors from the internet, NPMpro probably sees the address of a proxy, a tunnel or the Docker gateway instead of theirs: see [The logs show the wrong client IPs](Troubleshooting#the-logs-show-the-wrong-client-ips).

## GeoIP

Countries and networks (ASN) are counted whenever GeoIP databases exist. Without databases the map and the country and network lists are hidden and the rest works. Set GeoIP up under Settings, GeoIP (`/settings/geoip`); saving needs a signed-in session, an [API token](API-tokens-and-MCP) is refused.

- **DB-IP Lite** (the default) needs no account. Its Country and ASN databases are on by default and NPMpro checks for a new file every 7 days.
- **MaxMind GeoLite2** needs a free account: enter the account ID and license key ([create them here](https://www.maxmind.com/en/geolite2/signup)) and choose the editions (`GeoLite2-Country` and `GeoLite2-ASN` by default, `GeoLite2-City` optional). Its databases update every 3 days.

Only one provider is active. `GEOIP_PROVIDER` wins, else the saved provider, else MaxMind when an account ID and license key are set, else DB-IP. Switching keeps the other provider's files, so switching back needs no new download. NPMpro downloads by itself when the provider, the credentials or the databases change and when you use "Update now" (with MaxMind it needs a saved account ID and license key, with DB-IP at least one database). The files are stored in the data folder under `goaccess/geoip`, where GoAccess and the [geoblocking example](Security-Geoblocking#geoblocking) read them. The credit strings each provider requires are in [Privacy](Privacy#geoip-and-map-credits).

## CrowdSec tab

The CrowdSec tab (`/monitoring/crowdsec`) shows the active bans: total, added in the last 24 hours, by reason (the CrowdSec scenario), origin and type, a map and the newest bans. It needs the bouncer enabled in Settings, CrowdSec (see [CrowdSec](CrowdSec)) with an API key or a TLS client certificate. NPMpro reads the bans with those settings (including Verify TLS certificates), read-only, and asks the CrowdSec LAPI every 60 seconds. Only active bans are shown, no alerts. For alerts, decision management and CrowdSec metrics I recommend the companion project [CrowdSec Web UI](https://github.com/TheDuffman85/crowdsec-web-ui).

## Variables

Every setting on the Logs & monitoring and GeoIP pages has an environment variable that wins over the saved value and locks its field in the UI ("Set by environment"). The variables and their values are in [Configuration: Settings table](Configuration-Settings-table). `TRAFFIC_STATS` (`true` or `false`) is the only variable that sets traffic statistics. The MaxMind account ID and license key can come from files, see [Secrets from files](Configuration-Secrets-from-files#secrets-from-files).

## GoAccess

GoAccess builds a web log report from the access log.

1. Turn on GoAccess report under Settings, Logs & monitoring (or set `GOA=true`).
2. Restart the container. The setting applies at the start.
3. Open `/goaccess` of the web UI. Only signed-in administrators can reach it.

GoAccess reads the log files, so it turns on Write log files (`LOGROTATE`) at the start, and CrowdSec keeps it on too. Traffic statistics are a separate setting.

- **Log format:** GoAccess reads the format it started with (Settings, Logs & monitoring, Log format), so restart the container after you change it. The traffic statistics read both formats.
- **Options:** the GoAccess options are fields in the same block, all applied after a restart: keep report data (1 to 366 days, default 30), anonymize visitor IPs (off or level 1 to 3, default level 1), drop query strings (default on), full operating system versions (default on) and resolve host names (default on, this sends DNS queries for visitor IPs). `--agent-list --double-decode` are always used.
- **Own options:** `GOACLA` replaces these fields with your own GoAccess options and locks them. Its default matches the default fields above.
- **Geo data:** GoAccess uses the GeoIP databases of the active provider from the data folder (see [GeoIP](#geoip)) after a restart, unless `GOACLA` sets its own `--geoip-database`. After a provider switch GoAccess has no geo data until the new download has finished and the container has restarted.

## Events

Every event NPMpro records, when it is sent and what it carries are listed under [Notifications: Webhooks](Notifications-Webhooks#events).
