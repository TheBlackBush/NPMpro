# Monitoring: Live log

Part of [Monitoring](Monitoring).

## Live log

Administrators can follow the nginx logs and the backend log live, line by line, in the Live log tab of the Monitoring page or through a stream API. NPMpro reads the nginx log files itself (the backend log comes from memory), filters and redacts every line on the server, and sends the lines as [Server-Sent Events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events). Nothing is written to disk: a stream only forwards what nginx writes, and the last 2000 lines of each source stay in memory so a reconnect can continue. Both endpoints answer administrators only: a signed-in administrator, or an [API token](API-tokens-and-MCP) with its Administrator switch on. A request without a valid session or token gets 401, a signed-in user who is not an administrator gets 403. Most nginx sources need Write log files (`access` also works with Traffic statistics, `tls` also needs the TLS handshake log), see the table below. The `backend` source needs no setting.

### The Live log tab

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/monitoring-live-log-dark.png">
  <img alt="The Live log tab showing access log lines with the filters above them" src="images/monitoring-live-log-light.png" width="720">
</picture>

The tab (`/monitoring/live`) uses the stream API described below, so the same filters, redaction and limits apply. Only administrators see it, and the tab is always there because the backend log is always available (see [Sources](Monitoring#sources)). The tab opens on the first nginx source that is on (in the order of the Source list), else on the backend log, and stays on that source until you pick another: a log switch changed later does not move the view. When the sources cannot be loaded, the tab says so and opens nothing. When the chosen nginx source is off, a card names what is off (for example "Write log files is off") with a button to the Monitoring settings, and the Source list stays usable to pick another source. Turning the setting on is enough, the view starts by itself within a minute. The settings are in [Configuration](Configuration).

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
