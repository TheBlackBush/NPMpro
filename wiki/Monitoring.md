# Monitoring

Administrators use the Monitoring page to see how much traffic the hosts get, which IPs CrowdSec has banned and what the logs say right now. It is read-only. A short monitoring row on the dashboard shows the same figures for today.

| I want to | Go to |
| --- | --- |
| Count requests, bytes and visitors per host | [Traffic](#traffic) |
| See countries and networks on the map | [GeoIP](#geoip) |
| See the active CrowdSec bans | [CrowdSec tab](#crowdsec-tab) |
| Read a web log report | [GoAccess](#goaccess) |
| Follow a log line by line | [Live log](Monitoring-Live-log) |
| Read a log stream from a script | [Live log API](Monitoring-Live-log-API) |
| Know which events NPMpro records | [Events](#events) |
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
- **Local network:** private, loopback, link-local and CGNAT client addresses count as Local network. If many outside visitors show up there, a local proxy (the Docker userland proxy, a tunnel) hides their addresses: see [The logs show the wrong client IPs](Troubleshooting#the-logs-show-the-wrong-client-ips).
- **Top hosts:** a row groups one host with all its domain names and links to the page filtered to that host. Every top list shows at most 10 rows.
- **Show visitor IPs** (off by default) additionally stores the top visitor IPs. Turning it off deletes all stored IPs.
- **Count unique visitors** (off by default) shows how many different visitors each host has per day and for the selected range, without storing any IP. A visitor counts once per host and UTC day (IPv6 addresses per /64 network). A range starts at the beginning of its first UTC day, so 24 hours can cover two days, and the 1 hour range shows the current UTC day. A host that reaches the visitor limit on a day (100000 by default, 1000 to 1000000) shows "100000+". Turning it off deletes all stored hashes. How the hash is made and what it protects: [Privacy](Privacy#visitor-hashes).

The menu entry is there for every administrator, because the Live log tab always has the backend log. `/monitoring` opens the Traffic tab while traffic statistics are on or the CrowdSec bouncer is configured, else the Live log tab. The dashboard row follows the same rule.

## GeoIP

Countries and networks (ASN) are counted whenever GeoIP databases exist. Without databases the map and the country and network lists are hidden and the rest works. Set GeoIP up under Settings, GeoIP (`/settings/geoip`); saving needs a signed-in session, an [API token](API-tokens-and-MCP) is refused.

- **DB-IP Lite** (the default) needs no account. Its Country and ASN databases are on by default and NPMpro checks for a new file every 7 days.
- **MaxMind GeoLite2** needs a free account: enter the account ID and license key ([create them here](https://www.maxmind.com/en/geolite2/signup)) and choose the editions (`GeoLite2-Country` and `GeoLite2-ASN` by default, `GeoLite2-City` optional). Its databases update every 3 days.

Only one provider is active. `GEOIP_PROVIDER` wins, else the saved provider, else MaxMind when an account ID and license key are set, else DB-IP. Switching keeps the other provider's files, so switching back needs no new download. NPMpro downloads by itself when the provider, the credentials or the databases change and when you use "Update now" (with MaxMind it needs a saved account ID and license key, with DB-IP at least one database). The files are stored in the data folder under `goaccess/geoip`, where GoAccess and the [geoblocking example](Security-Geoblocking#geoblocking) read them. The credit strings each provider requires are in [Privacy](Privacy#geoip-and-map-credits).

## CrowdSec tab

The CrowdSec tab (`/monitoring/crowdsec`) shows the active bans: total, added in the last 24 hours, by reason (the CrowdSec scenario), origin and type, a map and the newest bans. It needs the bouncer enabled in Settings, CrowdSec (see [CrowdSec](CrowdSec)) with an API key or a TLS client certificate. NPMpro reads the bans with those settings, read-only, and asks the CrowdSec LAPI every 60 seconds. Only active bans are shown, no alerts. For alerts, decision management and CrowdSec metrics I recommend the companion project [CrowdSec Web UI](https://github.com/TheDuffman85/crowdsec-web-ui).

## Variables

Every setting on the Logs & monitoring and GeoIP pages has an environment variable that wins over the saved value and locks its field in the UI ("Set by environment"). The list is in [Configuration](Configuration). `TRAFFIC_STATS` (`true` or `false`) is the only variable that sets traffic statistics. The MaxMind account ID and license key can come from files, see [Secrets from files](Configuration-Secrets-from-files#secrets-from-files).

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

NPMpro watches for problems and changes and records each one as an event. Mail alerts for these events are set up under [Notifications](Notifications-Mail#mail-alerts).

State events describe a problem that lasts. Each one is sent when it starts or changes and once more when it recovers. While it stays bad, a reminder comes every 24 hours (the interval is a setting, see [Notifications](Notifications-Mail#mail-alerts)). A restart repeats nothing. The first time NPMpro sees an object that is healthy, nothing is sent.

Disabling a host, a dynamic DNS record or a backup schedule ends its problems without a recovery message, and no reminders follow. When it is enabled again, NPMpro checks it afresh. A restore that replaces hosts, certificates, dynamic DNS records or backup schedules does the same for them: their states are checked again after the restore.

- **Certificate expiring:** a certificate is inside its warning window (see [Configuration](Configuration), `CERT_WARNING_DAYS`) or has expired.
- **Certificate renewal failed:** a renewal run ended with an error for a certificate that is due, or a due certificate expired. One run can cover several certificates, and certbot gives one error text for the whole run, so each of them shows that text.
- **Host config error:** the nginx config of a host fails the nginx test.
- **Backup failed:** a backup failed. A scheduled run that was skipped counts as failed, like its last status.
- **GeoIP update failed:** the GeoIP databases could not be downloaded.
- **CrowdSec unreachable:** the CrowdSec LAPI has been unreachable for 5 minutes.
- **Dynamic DNS record failed:** a dynamic DNS record could not be updated.
- **Dynamic DNS record stopped:** the provider stopped a dynamic DNS record. NPMpro does not try it again until you act.

Action events mark something that was done. They are sent to [webhooks](Notifications-Webhooks#webhooks) only, never mailed, and each happens once:

- **Host created, updated, enabled, disabled and deleted.**
- **Certificate issued, renewed and deleted.**
- **Backup succeeded** (a scheduled run) and **backup restored.**
- **Database moved** and **database move failed.** A move is reported at the first start on the new database.
