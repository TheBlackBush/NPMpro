# Monitoring: Live log API

Part of [Monitoring](Monitoring).

## Parameters of the stream

| Parameter | Meaning |
| --- | --- |
| `source` | Required: `access`, `error`, `stream`, `tls` or `backend`. |
| `host` | One host: `proxy-N`, `redirection-N`, `dead-N`, `default` (the default site) or `npmpro` (the admin UI). `stream-N` only with the source `stream`; the other kinds only with the other sources. A key of the wrong kind, and any host with `backend`, is refused with 400. Without it, `access` and `stream` show every host except the admin UI (`npmpro`); `error` and `tls` lines carry no host id, so without a host they show everything, including the admin UI. For `error` and `tls` a numbered host is matched through its domain names in the line, and `default` or `npmpro` match nothing there. |
| `status` | A comma list of `2xx`, `3xx`, `4xx`, `5xx` and `other`. Only for `access` and `stream`; a line without a parsed status never matches it. Not with `backend` (400). |
| `q` | Plain text (at most 200 characters, spaces around it are removed), matched case-insensitive against the line as shown, after redaction. |
| `redact` | `1` (default) hides query strings and referrers, `0` shows them. Not with `backend` (400). |
| `history` | How many earlier lines to send first, from 0 up to the Lines shown on open setting (default: the setting). |

An unknown or repeated parameter, or one that does not fit the source, is answered with 400 before the stream starts. The `Last-Event-ID` header is how a browser resumes (see below).

## Event format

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

## History

When a stream opens, it sends the last matching lines of the current log file first (as many as the `history` parameter, at most the Lines shown on open setting, then `live`). The setting is under Settings, Logs & monitoring (section Live log, Lines shown on open: 0 to 1000, default 200) or `LIVE_LOG_HISTORY`, which locks it. 0 sends no history.

- For the nginx sources only the current file is read, never rotated files, and at most the last 8 MiB of it. A filter that matches little can therefore return fewer lines than asked for.
- The backend log has no file: its history comes from the 2000 entries in memory.
- History ends where the live part starts, so no line is sent twice and none is skipped between them. After a rotation just before the stream opened, there is no history; new lines still flow.
- A log file that does not exist only means there is no history.
