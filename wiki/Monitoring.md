# Monitoring

Administrators get a Monitoring page in the web UI with a Traffic tab (`/monitoring/traffic`), a CrowdSec tab (`/monitoring/crowdsec`) and a Live log tab (`/monitoring/live`, see [Live log](#live-log)), plus a short monitoring row on the dashboard (requests and error rate today, the active bans with the bans added in the last 24 hours and the five most common reasons, and the seven busiest countries today). It is read-only.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/monitoring-traffic-dark.png">
  <img alt="The Traffic tab with request totals, error rate and a requests chart" src="images/monitoring-traffic-light.png" width="720">
</picture>

- Traffic statistics are off by default. Turn them on under Settings, Logs & monitoring (`/settings/monitoring`). NPMpro then reads the nginx access log itself and counts requests, bytes sent and status classes per host. Switching the setting in the UI turns the access log on or off without a restart. With `LOGROTATE=true` or `TRAFFIC_STATS=true` the access log is already on when the container starts. Write log files (`LOGROTATE`) and GoAccess keep the access log on disk but do not turn traffic statistics on: only the setting or `TRAFFIC_STATS` does.
- Switching traffic statistics off stops reading the access log, so nothing new is stored. The stored statistics are kept until they age out (the retention period), unless you tick "Also delete the stored statistics" in the dialog that opens when you save the switch-off: then all stored counts, top lists, visitor IPs and visitor hashes are deleted before the setting is saved (if the delete fails, nothing is changed).
- The Monitoring menu entry shows for every administrator, because the Live log tab always has the backend log. `/monitoring` opens the Traffic tab while traffic statistics are on or the CrowdSec bouncer is configured, and the Live log tab when both are off. The monitoring row on the dashboard is only shown while traffic statistics are on or the CrowdSec bouncer is configured.
- Counts are stored per minute for the last 24 hours and per hour for the whole retention period (30 days by default, adjustable from 7 to 365 days).
- Requests for names that are not one of your hosts (the default site, requests by IP, random names) are grouped as "Other hosts". Requests for hosts with a trailing wildcard (`www.example.*`) or a regex name also land there.
- NPMpro's own requests are not counted: everything nginx receives on the admin UI port (`NPM_PORT`, also behind a remapped Docker port), which includes the container health check. If `NPM_PORT` is 80 or 443, only the health check itself (from the container or `NPM_IPV4_BINDING`) is left out. The access log records the receiving port as its last field (`$server_port`).
- Countries and networks (ASN) are always counted when GeoIP databases exist. Show visitor IPs (off by default) additionally stores the top visitor IPs. Turning it off deletes all stored IPs.
- Private, loopback, link-local and CGNAT client addresses count as Local network (house icon) in Monitoring, Traffic; the dashboard Top countries card leaves them out. Older rows stay Unknown. If many outside visitors show as Local network, a local proxy (the Docker userland proxy, a tunnel) hides their addresses: see [The logs show the wrong client IPs](Troubleshooting#the-logs-show-the-wrong-client-ips).
- Count unique visitors (Settings, Logs & monitoring, off by default) shows how many different visitors each host has per day and for the selected range, without storing any IP. Visitors are counted per UTC day, so the range count starts at the beginning of the UTC day the range starts on (24 hours can cover two calendar days, 7 days eight). For every visitor, host and UTC day NPMpro stores only a keyed hash: HMAC-SHA256 of the visitor IP with a random key that is created once and stored encrypted in the database (it never leaves the server), cut to the first 16 bytes. An IPv4-mapped IPv6 address counts as IPv4; other IPv6 addresses count per /64 network, so one device that changes its address counts once (several users on the same /64 count as one). The hashes are kept for the traffic retention days. Turning the setting off deletes all stored hashes before the change is saved. Each visitor is counted once per host and day (IPv6 addresses per /64 network), up to the visitor limit (Settings, Logs & monitoring, 100000 by default, 1000 to 1000000); when a host reaches it on a day the count is shown with a plus sign ("100000+"). The 1 hour range shows the visitors of the current UTC day.
- Top hosts are grouped per NPMpro host (proxy, redirection or 404 host) with all its domain names. A host row links to the page filtered to that host (the URL keeps `host_type` and `host_id`). Every top list shows at most 10 rows.
- GeoIP is set up under Settings, GeoIP (`/settings/geoip`); saving it needs a signed-in session, an [API token](API-tokens-and-MCP) is refused. Choose the provider first:
  - **DB-IP Lite** is the default. It needs no account: its Country and ASN databases are on by default, and NPMpro checks for a new monthly file once a week.
  - **MaxMind GeoLite2** needs a free account: enter your account ID and license key ([create them here](https://www.maxmind.com/en/geolite2/signup)) and choose the editions (`GeoLite2-Country` and `GeoLite2-ASN` by default, `GeoLite2-City` is optional). Its databases update every 3 days.
- Exactly one provider is active and only its databases are used. The active provider is `GEOIP_PROVIDER` when it is set, else the provider saved in the UI, else MaxMind when an account ID and license key are set, else DB-IP. A switch keeps the other provider's files on disk, so switching back needs no new download. The GeoLite2 EULA asks you to delete copies older than 30 days, so MaxMind users should remove files they no longer use.
- NPMpro downloads the databases itself: when the provider, the credentials or the databases are changed, when "Update now" is used, and automatically: MaxMind every 3 days, DB-IP every 7 days. A failed automatic update is retried after 24 hours. Update now needs a saved account ID and license key with MaxMind, and at least one database selected with DB-IP. A separate geoipupdate container is not needed anymore (the old container still works, but is legacy). The files are stored in the data folder under `goaccess/geoip`, the same place GoAccess and the [geoblocking example](Security-Geoblocking#geoblocking) read them from. Without databases the map and the country and network lists are hidden, the rest works.
- CrowdSec bans: the CrowdSec tab shows the currently active bans (total, added in the last 24 hours, by reason (the CrowdSec scenario), origin and type, a map and the newest bans). It needs the bouncer enabled in Settings, CrowdSec (see [CrowdSec](CrowdSec)) with an API key or a TLS client certificate. NPMpro reads the bans with those settings (including Verify TLS certificates), read-only, and polls the LAPI every 60 seconds. It needs no additional key. Only active bans are shown, no alerts.
- Credits: the GeoIP credit of the active provider is shown under the traffic map and in Settings, GeoIP; the footer credits both providers. With DB-IP Lite it reads "IP Geolocation by DB-IP" under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); with MaxMind GeoLite2 it reads "This product includes GeoLite Data created by MaxMind, available from https://www.maxmind.com."
- Map data: the country shapes of the maps come from [world-atlas](https://github.com/topojson/world-atlas) (Natural Earth, public domain) and are drawn with [react-simple-maps](https://github.com/zcreativelabs/react-simple-maps) (MIT).
- For alerts, decision management and CrowdSec metrics I recommend the companion project [CrowdSec Web UI](https://github.com/TheDuffman85/crowdsec-web-ui).
- The TLS handshake log (`/data/nginx/logs/tls.log`, setting TLS handshake log under Settings, Logs & monitoring) is for CrowdSec. Neither the traffic statistics nor GoAccess read it, see [CrowdSec](CrowdSec-TLS-handshake-log#tls-handshake-log).
- Environment variables win over the saved value and lock their field in the UI ("Set by environment"):
  - `TRAFFIC_STATS` (`true` or `false`); it is the only variable that sets traffic statistics (`LOGROTATE` and `GOA` do not)
  - `TRAFFIC_RETENTION_DAYS` (7 to 365, default 30; any other value stops the container from starting)
  - `TRAFFIC_SHOW_IPS` (`true` or `false`, default false)
  - `TRAFFIC_UNIQUE_VISITORS` (`true` or `false`, default false)
  - `TRAFFIC_VISITORS_CAP` (visitor limit per host and day, 1000 to 1000000, default 100000; any other value stops the container from starting)
  - `GEOIP_PROVIDER` (`dbip` or `maxmind`; it locks the provider choice)
  - `GEOIP_DBIP_EDITIONS` (DB-IP only, `Country` and `ASN` separated by a space, both on by default)
  - `GEOIP_ACCOUNT_ID`, `GEOIP_LICENSE_KEY` and `GEOIP_EDITIONS` (MaxMind only; `GEOIP_EDITIONS` is space separated, for example `GeoLite2-Country GeoLite2-ASN`; unknown edition names are ignored, and if none is valid the variable is ignored and the field stays editable)
  - `GEOIP_ACCOUNT_ID_FILE` and `GEOIP_LICENSE_KEY_FILE` read the account id and the license key from files instead, see [Secrets from files](Configuration-Secrets-from-files#secrets-from-files)

## GoAccess

GoAccess builds a web log report from the access log. Turn on GoAccess report under Settings, Logs & monitoring (or set `GOA=true`); it applies after a restart of the container. The report is then served under `/goaccess` of the web UI and only reachable for signed-in administrators. GoAccess reads the log files, so it turns on `LOGROTATE` at the start: Write log files stays on while it runs (CrowdSec keeps it on too). Traffic statistics are a separate setting and stay as they are.
- GoAccess reads the log format it started with (Settings, Logs & monitoring, Log format), so restart the container after you change the format. In the JSON format GoAccess leaves empty values (referrer, user) out of its panels, where the classic format lists them as `-`. The traffic statistics of NPMpro read both formats, also in a file that changes from one to the other.
- The GoAccess options are fields in the same block, all applied after a restart: keep report data (1 to 366 days, default 30), anonymize visitor IPs (off or level 1 to 3, default level 1), drop query strings (default on), full operating system versions (default on) and resolve host names (default on, this sends DNS queries for visitor IPs). `--agent-list --double-decode` are always used.
- `GOACLA` replaces these fields with your own GoAccess options and locks them. Its default matches the default fields: `--agent-list --real-os --double-decode --anonymize-ip --anonymize-level=1 --keep-last=30 --with-output-resolver --no-query-string`.
- When GeoIP databases are in the data folder under `goaccess/geoip` (downloaded by NPMpro, see Settings, GeoIP; the files of the active provider, DB-IP or GeoLite2), GoAccess uses them automatically after a restart, unless `GOACLA` sets its own `--geoip-database`. GoAccess picks up a provider switch only at the next container start: until the new provider's download has finished and the container has restarted, GoAccess has no geo data.

## Live log

Administrators can follow the nginx logs and the backend log live, line by line, in the Live log tab of the Monitoring page or through a stream API. NPMpro reads the nginx log files itself (the backend log comes from memory), filters and redacts every line on the server, and sends the lines as [Server-Sent Events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events). Nothing is written to disk: a stream only forwards what nginx writes, and the last 2000 lines of each source stay in memory so a reconnect can continue. Both endpoints answer administrators only: a signed-in administrator, or an [API token](API-tokens-and-MCP) with its Administrator switch on. A request without a valid session or token gets 401, a signed-in user who is not an administrator gets 403. Most nginx sources need Write log files (`access` also works with Traffic statistics, `tls` also needs the TLS handshake log), see the table below. The `backend` source needs no setting.

### The Live log tab

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/monitoring-live-log-dark.png">
  <img alt="The Live log tab showing access log lines with the filters above them" src="images/monitoring-live-log-light.png" width="720">
</picture>

The tab (`/monitoring/live`) uses the stream API described below, so the same filters, redaction and limits apply. Only administrators see it, and the tab is always there because the backend log is always available (see [Sources](#sources)). The tab opens on the first nginx source that is on (in the order of the Source list), else on the backend log, and stays on that source until you pick another: a log switch changed later does not move the view. When the sources cannot be loaded, the tab says so and opens nothing. When the chosen nginx source is off, a card names what is off (for example "Write log files is off") with a button to the Monitoring settings, and the Source list stays usable to pick another source. Turning the setting on is enough, the view starts by itself within a minute. The settings are in [Configuration](Configuration).

- **Toolbar:** Source (Access log, Error log, Stream log, TLS handshake log, Backend log; a source that is off is marked "(off)" and can still be chosen to see why), Host and Status (2xx, 3xx, 4xx, 5xx, Other; Status only for the access and stream logs), a search box and "Hide query strings and referrers" (on by default; it is the `redact` parameter). With the Backend log chosen, Host, Status and the query string box are hidden. The search waits half a second after you stop typing and finds the text in the line as shown, and the matches are highlighted. Any change of a filter or of the source opens a new stream.
- **Host:** "All hosts" is the default. For the access log it leaves out the Admin UI; choose "Admin UI" to see it. The list holds the Default site, the Admin UI and the proxy, redirection and 404 hosts by their first domain name (with "+N" for further names). For the stream log it lists the streams by incoming port. The error and TLS logs have no host id on their lines: there the list holds only the proxy, redirection and 404 hosts (no Default site or Admin UI), a chosen host keeps the lines that name one of its domain names (as `server:` or `host:`), and "All hosts" shows every line.
- **Columns:** the access log shows Time, Host, Client, Request, Status and Size; the stream log shows Time, Stream, Client, Protocol, Status, Sent / received and Duration. The Time is in your browser's time zone. On a phone each line is stacked. Error, TLS and backend lines are shown as plain text. A line that cannot be parsed is also shown as plain text.
- **Detail row:** click a parsed line to open it (backend lines have none). It shows the whole line and, for the access log, the User agent, Request time and Remote user. "Copy line" copies the line (if the browser does not allow it, the line is selected so you can press Ctrl+C).
- **Newest at the bottom:** lines are added at the bottom and the view follows them while you are at the bottom. If you scroll up, it stays where it is and a "N new lines" button appears at the bottom of the list; it jumps to the end and follows again (so does the End key in the list).
- **Pause and Resume:** Pause stops the list. New lines are still received and kept, and the button changes to "Resume (N new lines)". A paused view stays paused when you change a filter or the source; the new stream then fills up behind it until you resume. "Clear view" empties the list.
- **Lines kept in the browser:** at most 2000 lines. When more arrive, the oldest are dropped and a note "Older lines were dropped" appears at the top. Lines that arrive while paused count too.
- **Dividers:** "Lines above were shown when the view opened" separates the history from live lines. "Log file rotated" and "Some lines may be missing here" (a resume that could not be completed) mark those events, and "N lines skipped (too many at once)" shows the `skipped` event.
- **Connection:** the toolbar shows Connecting, Live, Reconnecting or Closed. After the hourly end of a stream, an NPMpro restart or a dropped network the browser opens the stream again by itself (Reconnecting): it continues after the last line it got, and a view that got no live line yet (only the history) starts over with a fresh history instead of showing it twice. When the browser cannot open it again (for example while NPMpro is still starting), the view shows Closed. A closed stream says why ("The connection was lost.", "Too many live log views are open. Close one and reconnect." or "Your access ended.") and has a Reconnect button. When the sign-in session ends, the page renews it and opens the stream again, up to 3 times in a row. A line "Waiting for the log file" shows while the file does not exist yet.
- **Hidden tab:** a browser tab that stays hidden for 5 minutes closes its stream, so it does not hold one of the 5 streams per user. When you return, the view opens a fresh stream with history (it cannot continue where it stopped, so lines written in between are only in the history if they fit in Lines shown on open).

| Endpoint | Purpose |
| --- | --- |
| `GET /api/monitoring/logs/sources` | Lists the five sources (`access`, `error`, `stream`, `tls`, `backend`), whether each is written now, and the Lines shown on open setting (`history`). An unavailable source carries a `reason`. |
| `GET /api/monitoring/logs/stream` | Streams one source as Server-Sent Events. |

### Sources

An nginx source is available only while its log file is written. The `backend` source is always available. This follows the effective settings, so an environment variable that locks a setting counts.

| Source | File | Available when | Reason when it is not |
| --- | --- | --- | --- |
| `access` | `/data/nginx/logs/access.log` | Write log files or Traffic statistics is on | `access-off` |
| `error` | `/data/nginx/logs/error.log` | Write log files is on | `files-off` |
| `stream` | `/data/nginx/logs/stream.log` | Write log files is on | `files-off` |
| `tls` | `/data/nginx/logs/tls.log` | Write log files and TLS handshake log are on | `files-off` or `tls-off` |
| `backend` | none (memory) | Always | none |

**Backend log:** what NPMpro's backend logs, kept in memory (the last 2000 entries) and lost on a restart; library output and other services stay in `docker logs`. Before an entry is kept, these are replaced by `[hidden]`: private key blocks; Authorization and Bearer values; the user name and password in a URL; the query string of a URL, also of a path such as `/api/x?code=1`; JWTs; and the value of a `key=value`, `key: value`, `key => value` or JSON pair whose key names a secret. A key names a secret when it ends in password, passwd, secret, token or credentials (`smtp_password`, `dbToken`), or in key, pass or auth after `_`, `-`, a capital letter or a word such as api, user or access (`dns_cloudflare_api_key`, `dns_hurricane_electric_pass`, `dns_wedos_auth`, `apiKey`, `userkey`), which covers the secret keys of every DNS provider's credentials; words such as monkey, bypass or author, and a bare `key`, are not keys that name a secret. A quoted value is hidden up to its closing quote, a list or object value as a whole, and a line that starts with such a pair and a spaced `=` or `:` (a credentials file line, `dns_linode_key = ...`) to its end; otherwise a value ends at the first space or separator. The value of every secret variable (also one given through a `_FILE` variable) of 8 or more characters is replaced wherever it appears in a line, also in its JSON and escaped forms; a shorter value is not hidden by value. A secret in free text, or under a key name that does not look like one, is not recognised: this is a filter for the usual forms, not a guarantee for every possible text. A line is plain text, `<ISO time> [<scope>] <type> <message>` (for example `2026-12-02T10:00:00.000Z [Setup] info message`), with no fields and no detail row. Only `q` and `history` apply to it.

A stream that is opened while its source is off stays open and sends `state off` with the reason. When the source is switched on, the stream starts by itself (within a minute), with its history. A missing file (nothing written yet) is shown as `state waiting` and is read from its start once it appears.

### Parameters of the stream

| Parameter | Meaning |
| --- | --- |
| `source` | Required: `access`, `error`, `stream`, `tls` or `backend`. |
| `host` | One host: `proxy-N`, `redirection-N`, `dead-N`, `default` (the default site) or `npmpro` (the admin UI). `stream-N` only with the source `stream`; the other kinds only with the other sources. A key of the wrong kind, and any host with `backend`, is refused with 400. Without it, `access` and `stream` show every host except the admin UI (`npmpro`); `error` and `tls` lines carry no host id, so without a host they show everything, including the admin UI. For `error` and `tls` a numbered host is matched through its domain names in the line, and `default` or `npmpro` match nothing there. |
| `status` | A comma list of `2xx`, `3xx`, `4xx`, `5xx` and `other`. Only for `access` and `stream`; a line without a parsed status never matches it. Not with `backend` (400). |
| `q` | Plain text (at most 200 characters, spaces around it are removed), matched case-insensitive against the line as shown, after redaction. |
| `redact` | `1` (default) hides query strings and referrers, `0` shows them. Not with `backend` (400). |
| `history` | How many earlier lines to send first, from 0 up to the Lines shown on open setting (default: the setting). |

An unknown or repeated parameter, or one that does not fit the source, is answered with 400 before the stream starts. The `Last-Event-ID` header is how a browser resumes (see below).

### Event format

Each event carries one JSON object as its data. A comment `: hb` follows every 15 seconds so that proxies keep the connection open.

| Event | Data | Meaning |
| --- | --- | --- |
| `line` | `raw`; `history: true` on the opening lines; `fields` on `access` and `stream` lines that parse | One line that passes the filter. History lines carry `history: true` and the same `fields` as live lines; live lines carry no `history` key. Every live line has an SSE `id:` (`<epoch>-<seq>`), which the browser sends back as `Last-Event-ID` when it reconnects. |
| `live` | none | The history is complete; from here on lines are new. |
| `state` | `state`, `reason` | `live`, `waiting` (file missing), `off` (with the reason) or `rotated`. Sent on change only. |
| `skipped` | `count` | Lines left out because of the per-tick cap or a slow client. |
| `gap` | none | A resume that cannot be completed: lines may be missing. |
| `closed` | `reason`, `reconnect` | Sent right before the server ends the stream. |

The reasons of `closed` are `lifetime`, `session`, `revoked`, `limit-user`, `limit-total`, `slow`, `error` and `shutdown` (NPMpro stops); `reconnect` says whether a client should open the stream again.

### History

When a stream opens, it sends the last matching lines of the current log file first (as many as the `history` parameter, at most the Lines shown on open setting, then `live`). The setting is under Settings, Logs & monitoring (section Live log, Lines shown on open: 0 to 1000, default 200) or `LIVE_LOG_HISTORY`, which locks it. 0 sends no history.

- For the nginx sources only the current file is read, never rotated files, and at most the last 8 MiB of it. A filter that matches little can therefore return fewer lines than asked for.
- The backend log has no file: its history comes from the 2000 entries in memory.
- History ends where the live part starts, so no line is sent twice and none is skipped between them. After a rotation just before the stream opened, there is no history; new lines still flow.
- A log file that does not exist only means there is no history.

### Filters and redaction

Every line, from the history, live or resumed, is first cleaned: escape sequences and control characters are removed (a tab stays) and a line is cut at 16384 characters with a `[cut]` marker. Then it is redacted; a value that the cut ends is hidden up to the cut. The server applies the host, status and text filter to the redacted line, so a value that is hidden never matches the text filter.

- Query strings of request targets and the referrer are hidden (`?[hidden]`, `[hidden]`) unless `redact=0`. This also applies to the raw line of each `line` event.
- The user name and password of a URL (`user:pass@`) are always removed anywhere in the line, whatever `redact` says.
- Visitor IPs are always shown to administrators in the live log, whatever Show visitor IPs says. That setting only controls what the traffic statistics store.

### Limits

- At most 5 streams per user and 20 in total. A stream above the limit gets `closed` with `limit-user` or `limit-total` and no reconnect.
- At most 500 lines per stream and 500 ms tick. More matching lines give a `skipped` event with the number left out. A client that does not read for 10 seconds is closed with `slow`.
- A stream ends after 1 hour (`lifetime`, reconnect) and a browser opens it again, with `Last-Event-ID` when it got a line with an id (only live lines carry one); without it the stream starts over with history.
- NPMpro checks the credential of every open stream once a minute. A session or token that has expired ends the stream with `session` and a reconnect; a revoked session, a disabled user or one who is no longer an administrator ends it with `revoked`.
- NPMpro keeps the last 2000 lines (at most 8 Mi characters) of each source in memory, so a reconnect with `Last-Event-ID` continues without a hole. When the id is too old or unknown, you get a `gap` and new lines continue.

### Rotation

NPMpro reads the files every 500 ms. A log that is truncated in place (`copytruncate`) loses the lines written between the last read and the truncation, at most one tick. A log that is renamed and replaced loses the end of the old file that was not read yet. Both show `state rotated` once, then the new file is read from its start. One case cannot be told apart from a file that only grew: a file that is truncated and written past its old size again before the next read is read on from the old position, so the lines before that position are lost and `state rotated` may not be shown.

### Reverse proxies in front of NPMpro

The nginx of NPMpro sends the stream on without buffering or compression and waits up to 1 hour for a line. A proxy or CDN in front of NPMpro must not buffer or compress `text/event-stream` either (for nginx: `proxy_buffering off`), or lines arrive late or in bursts.

## Events

NPMpro watches for problems and changes and records each one as an event. Mail alerts for these events are set up under [Notifications](Notifications#mail-alerts).

State events describe a problem that lasts. Each one is sent when it starts or changes and once more when it recovers. While it stays bad, a reminder comes every 24 hours (the interval is a setting, see [Notifications](Notifications#mail-alerts)). A restart repeats nothing. The first time NPMpro sees an object that is healthy, nothing is sent.

Disabling a host, a dynamic DNS record or a backup schedule ends its problems without a recovery message, and no reminders follow. When it is enabled again, NPMpro checks it afresh. A restore that replaces hosts, certificates, dynamic DNS records or backup schedules does the same for them: their states are checked again after the restore.

- **Certificate expiring:** a certificate is inside its warning window (see [Configuration](Configuration), `CERT_WARNING_DAYS`) or has expired.
- **Certificate renewal failed:** a renewal run ended with an error for a certificate that is due, or a due certificate expired. One run can cover several certificates, and certbot gives one error text for the whole run, so each of them shows that text.
- **Host config error:** the nginx config of a host fails the nginx test.
- **Backup failed:** a backup failed. A scheduled run that was skipped counts as failed, like its last status.
- **GeoIP update failed:** the GeoIP databases could not be downloaded.
- **CrowdSec unreachable:** the CrowdSec LAPI has been unreachable for 5 minutes.
- **Dynamic DNS record failed:** a dynamic DNS record could not be updated.
- **Dynamic DNS record stopped:** the provider stopped a dynamic DNS record. NPMpro does not try it again until you act.

Action events mark something that was done. They are sent to [webhooks](Notifications#webhooks) only, never mailed, and each happens once:

- **Host created, updated, enabled, disabled and deleted.**
- **Certificate issued, renewed and deleted.**
- **Backup succeeded** (a scheduled run) and **backup restored.**
- **Database moved** and **database move failed.** A move is reported at the first start on the new database.
