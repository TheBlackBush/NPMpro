# Monitoring: Live log

For administrators who want to follow the nginx logs or the backend log line by line.

Part of [Monitoring](Monitoring). To read the stream from a script, see [Live log API](Monitoring-Live-log-API).

## Live log

The Live log tab of the Monitoring page (`/monitoring/live`) shows the nginx logs and the backend log as they are written. NPMpro reads the nginx log files itself (the backend log comes from memory), filters and redacts every line on the server and sends it to the browser. Nothing is written to disk: the last 2000 lines of each source stay in memory so a reconnect can continue.

Only administrators can use it. The tab is always there, because the backend log needs no setting. The nginx logs need Write log files (`access` also works with Traffic statistics, `tls` also needs the TLS handshake log), see [Sources](#sources). The settings are in [Configuration](Configuration).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/monitoring-live-log-dark.png">
  <img alt="The Live log tab showing access log lines with the filters above them" src="images/monitoring-live-log-light.png" width="720">
</picture>

### The Live log tab

The tab opens on the first nginx source that is on, else on the backend log. If you choose a source that is off, a card says what to switch on (for example "Write log files is off") with a button to the Monitoring settings. Turning the setting on is enough: the view starts by itself within a minute.

- **Toolbar:** Source (Access log, Error log, Stream log, TLS handshake log, Backend log; a source that is off is marked "(off)"), Host, Status (2xx, 3xx, 4xx, 5xx, Other; access and stream logs only), a search box and "Hide query strings and referrers" (on by default). With the backend log, only Source and the search box apply. The search finds text in the line as shown and highlights the matches. A change of a filter or of the source opens a new stream.
- **Host:** "All hosts" is the default and leaves out the Admin UI for the access log; choose "Admin UI" to see it. The list holds the Default site, the Admin UI and your proxy, redirection and 404 hosts by their first domain name. For the stream log it lists the streams by incoming port. Error and TLS lines carry no host id, so a chosen host keeps the lines that name one of its domain names.
- **Local clients:** with [Hide local network traffic](Monitoring#hide-local-traffic) on, the lines of local clients (and of Tailscale clients with the second switch) are left out of the view of the access, stream, error and TLS logs, and the toolbar has the checkbox "Hide local network lines" ("Hide local network and Tailscale lines" with both switches on). Untick it to see them in this view, earlier lines and new ones; the setting, the Traffic tab and the dashboard stay as they are, and the checkbox is ticked again the next time you open the tab. The log files always keep these lines. An error line that names no client stays, and so does a very long one, because nginx may have cut off its client address. The backend log is complete. A view that is already open follows a changed setting within a minute; lines it already shows stay.
- **Columns:** the access log shows Time (in your browser's time zone; the whole line in the detail row, and error, TLS and backend lines, use the time zone of the container, `TZ`), Host, Client, Request, Status and Size. The stream log shows Time, Stream, Client, Protocol, Status, Sent / received and Duration. Other lines are plain text.
- **Detail row:** click a parsed line to see the whole line and, for the access log, the User agent, Request time and Remote user. "Copy line" copies it.
- **Newest at the bottom:** the view follows new lines while you are at the bottom. If you scroll up, it stays and a "N new lines" button jumps back to the end.
- **Pause and Resume:** Pause stops the list. New lines are still received and kept, and the button shows "Resume (N new lines)". "Clear view" empties the list.
- **Lines kept:** at most 2000 in the browser. The oldest are dropped when more arrive.
- **Connection:** the toolbar shows Connecting, Live, Reconnecting or Closed. The browser reconnects by itself after the hourly end of a stream, a restart of NPMpro or a dropped network and continues after its last line. A closed stream says why and has a Reconnect button.
- **History:** a stream that opens shows the last lines first (Lines shown on open, Settings, Logs & monitoring, default 200).
- **Hidden tab:** a tab that stays hidden for 5 minutes closes its stream. When you return, the view opens a fresh stream with history.

### Sources

An nginx source is available only while its log file is written. This follows the effective settings, so an environment variable that locks a setting counts.

| Source | File | Available when | Reason when it is not |
| --- | --- | --- | --- |
| `access` | `/data/nginx/logs/access.log` | Write log files or Traffic statistics is on | `access-off` |
| `error` | `/data/nginx/logs/error.log` | Write log files is on | `files-off` |
| `stream` | `/data/nginx/logs/stream.log` | Write log files is on | `files-off` |
| `tls` | `/data/nginx/logs/tls.log` | Write log files and TLS handshake log are on | `files-off` or `tls-off` |
| `backend` | none (memory) | Always | none |

The backend log is what NPMpro's backend logs, kept in memory (the last 2000 entries) and lost on a restart. Library output and other services stay in `docker logs`.

### Filters and redaction

Every line is cleaned first: escape sequences and control characters are removed and a line is cut at 16384 characters with a `[cut]` marker. Then it is redacted, and the host, status and text filters run on the redacted line, so a hidden value never matches the search.

- Query strings of request targets and the referrer are hidden unless you switch "Hide query strings and referrers" off.
- The user name and password of a URL (`user:pass@`) are always removed, whatever that switch says.
- In the backend log, private key blocks, Authorization and Bearer values, JWTs, the query string of a URL, the value of a key that names a secret (password, token, secret, credentials, API keys) and the value of every secret environment variable of 8 or more characters (also from a `_FILE` variable) are replaced by `[hidden]`.
- Visitor IPs are always shown to administrators, whatever Show visitor IPs says. That setting only controls what the traffic statistics store.

The redaction is a filter for the usual forms, not a guarantee. A secret in free text or under an unusual key name is not recognised.

### Limits

- At most 5 streams per user and 20 in total. A stream above the limit is closed and does not reconnect.
- A stream ends after 1 hour and the browser opens it again.
- NPMpro checks the sign-in of every open stream once a minute. A stream whose session ended, was revoked or whose user lost the administrator role is closed.
- After a log rotation, lines written at that moment can be missing.

### Reverse proxies in front of NPMpro

The nginx of NPMpro sends the stream on without buffering or compression. A proxy or CDN in front of NPMpro must not buffer or compress `text/event-stream` either (for nginx: `proxy_buffering off`), or lines arrive late or in bursts.
