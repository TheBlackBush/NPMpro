# Monitoring: Live log API

For developers who read the live log from a script or another tool. UI users need [Live log](Monitoring-Live-log).

Part of [Monitoring](Monitoring).

## Endpoints

Both endpoints answer administrators only: a signed-in administrator, or an [API token](API-tokens-and-MCP) with its Administrator switch on. A request without a valid session or token gets 401, a signed-in user who is not an administrator gets 403.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/monitoring/logs/sources` | Lists the five sources (`access`, `error`, `stream`, `tls`, `backend`), whether each is written now, the Lines shown on open setting (`history`) and which clients' lines the nginx sources leave out (`hidden.classes`: a list, empty, with `local`, or with `local` and `tailscale`, see [Hide local traffic](Monitoring#hide-local-traffic)). An unavailable source carries a `reason`, see [Sources](Monitoring-Live-log#sources). |
| `GET /api/monitoring/logs/stream` | Streams one source as [Server-Sent Events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events). |

## Parameters of the stream

| Parameter | Meaning |
| --- | --- |
| `source` | Required: `access`, `error`, `stream`, `tls` or `backend`. |
| `host` | One host: `proxy-N`, `redirection-N`, `dead-N`, `default` (the default site) or `npmpro` (the admin UI). `stream-N` only with `stream`, the other kinds only with the other sources. Any host with `backend` is refused with 400. Without it, `access` and `stream` show every host except `npmpro`, and `error` and `tls` show every line. For `error` and `tls` a numbered host matches the lines that name its domain names; `default` and `npmpro` match nothing there. |
| `status` | A comma list of `2xx`, `3xx`, `4xx`, `5xx` and `other`. Only for `access` and `stream`. A line without a parsed status never matches it. |
| `q` | Plain text (at most 200 characters), matched case-insensitive against the line as shown, after redaction. |
| `redact` | `1` (default) hides query strings and referrers, `0` shows them. |
| `hide_local` | `1` (default) leaves out the lines that [Hide local traffic](Monitoring#hide-local-traffic) hides, `0` shows them in this stream. Without effect while the setting is off. |
| `history` | How many earlier lines to send first, from 0 up to the Lines shown on open setting (default: the setting). |

`status`, `redact` and `hide_local` are refused with 400 for `backend`. A changed Hide local traffic setting reaches an open stream within a minute, unless the stream was opened with `hide_local=0`. An unknown or repeated parameter, or one that does not fit the source, is answered with 400 before the stream starts. A browser resumes with the `Last-Event-ID` header (see below).

## Event format

Each event carries one JSON object as its data. A comment `: hb` follows every 15 seconds so that proxies keep the connection open.

| Event | Data | Meaning |
| --- | --- | --- |
| `line` | `raw`; `history: true` on the opening lines; `fields` on `access` and `stream` lines that parse | One line that passes the filter. Every live line has an SSE `id:` (`<epoch>-<seq>`), which the browser sends back as `Last-Event-ID` when it reconnects. |
| `live` | none | The history is complete; from here on lines are new. |
| `state` | `state`, `reason` | `live`, `waiting` (file missing), `off` (with the reason) or `rotated`. Sent on change only. |
| `skipped` | `count` | Lines left out because a stream is capped at 500 lines per 500 ms or a client is slow. |
| `gap` | none | A resume that cannot be completed: lines may be missing. |
| `closed` | `reason`, `reconnect` | Sent right before the server ends the stream. |

A stream opened while its source is off stays open and sends `state off`. When the source is switched on, it starts by itself within a minute, with its history. A missing file is `state waiting` and is read from its start once it appears.

The reasons of `closed` are `lifetime` (after 1 hour), `session`, `revoked`, `limit-user`, `limit-total`, `slow` (a client that does not read for 10 seconds), `error` and `shutdown`. `reconnect` says whether a client should open the stream again.

## History

When a stream opens, it sends the last matching lines of the current log file first (as many as the `history` parameter, then `live`). The Lines shown on open setting (Settings, Logs & monitoring, Live log; 0 to 1000, default 200) or `LIVE_LOG_HISTORY`, which locks it, sets the most. 0 sends no history.

- For the nginx sources only the current file is read, at most its last 8 MiB, so a filter that matches little can return fewer lines than asked for. The backend log has no file: its history comes from the 2000 entries in memory.
- History ends where the live part starts, so no line is sent twice and none is skipped between them. A log file that does not exist only means there is no history.
- A resume with `Last-Event-ID` continues without a hole while that line is among the last 2000 lines (at most 8 Mi characters) that NPMpro keeps in memory per source. An id that is too old or unknown gives a `gap` and new lines continue.
