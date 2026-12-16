# CrowdSec: Log format

For administrators who write their own parser, `jq` query or dashboard for the NPMpro logs, or who pick the log format. Part of [CrowdSec](CrowdSec).

## Log format

NPMpro writes the access log (`access.log`) and the stream log (`stream.log`) with one line per request or stream session. New installs write them as JSON, installs from before in the classic format, see [JSON log format](#json-log-format-and-the-npmpro-parser). The tables below show the classic format: fields are separated by spaces and text fields are in quotes. A value nginx does not have (for example the upstream status of a request without an upstream) is written as `-`. An empty value is written as nothing: the server port of a request over the internal unix socket, and the server name `""` of a request without a host name. The [acquisition file](CrowdSec-Install#4-create-the-acquisition-file) reads the access log, and the parser `TheBlackBush/npmpro-logs` of the collection reads all fields.

The access log has these fields, in this order:

| Field | nginx variable | Example |
|---|---|---|
| Time | `[$time_local]` | `[26/Oct/2026:09:00:12 +0000]` |
| Host | `$host$is_request_port$request_port` | `app.example.com` |
| Client IP | `$remote_addr` | `192.168.2.30` |
| Request time (seconds) | `$request_time` | `0.113` |
| Request | `"$request"` | `"GET /api/items HTTP/2.0"` |
| Status | `$status` | `200` |
| Bytes sent | `$bytes_sent` | `4096` |
| Referer | `"$http_referer"` | `"https://app.example.com/"` |
| User agent | `"$http_user_agent"` | `"Mozilla/5.0 (X11; Linux x86_64) Firefox/131.0"` |
| Remote user | `"$remote_user"` | `"-"` |
| Response content type | `"$sent_http_content_type"` | `"application/json"` |
| TLS protocol | `$ssl_protocol` | `TLSv1.3` |
| TLS cipher | `$ssl_cipher` | `TLS_AES_256_GCM_SHA384` |
| TLS curve | `$ssl_curve` | `X25519MLKEM768` |
| Cache status | `$upstream_cache_status` | `-` |
| Port | `$server_port` | `443` |
| Server name | `"$server_name"` | `"app.example.com"` |
| Host id | `$npmpro_host_id` | `proxy-3` |
| Request id | `$request_id` | `c07d5e1a92b84f36a8d4e0b7c15f2a98` |
| Connection | `$connection` | `41` |
| Upstream status | `"$upstream_status"` | `"502, 200"` |
| Upstream response time | `"$upstream_response_time"` | `"0.001, 0.112"` |

The stream log has these fields, in this order:

| Field | nginx variable | Example |
|---|---|---|
| Time | `[$time_local]` | `[26/Oct/2026:09:05:44 +0000]` |
| Port | `$server_port` | `2222` |
| Client IP | `$remote_addr` | `203.0.113.9` |
| Protocol | `$protocol` | `TCP` |
| TLS protocol | `$ssl_preread_protocol` | `TLSv1.3` |
| Status | `$status` | `200` |
| Bytes sent | `$bytes_sent` | `1842` |
| Bytes received | `$bytes_received` | `512` |
| Session time (seconds) | `$session_time` | `12.304` |
| Stream id | `$npmpro_stream_id` | `stream-4` |

The stream id is `-` when the server does not set one.

### JSON log format and the NPMpro parser

Settings, Logs & monitoring has a Log format setting (`NGINX_LOG_FORMAT`): **Classic** or **JSON**. New installs start with JSON, installs from before keep Classic until you change it. A tool that reads only classic lines needs `NGINX_LOG_FORMAT=classic`. Both hold the same fields in the same order. JSON writes one object per line. A key is the nginx variable of the tables above without the `$` and without `npmpro_`: `time_local`, `remote_addr`, `request_time`, `status`, `host_id` (`$npmpro_host_id`), `stream_id` (`$npmpro_stream_id`). The Host field is `host`.

Every value is a string, and `""` when empty, including numbers such as `status` and `request_time`: use `tonumber` for comparisons. `host_id` and `stream_id` are `-` when no id is set (for example on a malformed request that nginx refuses itself), so look for `"-"`, not `""`.

```sh
jq -r 'select(.status == "404") | .request' /opt/npmpro/nginx/logs/access.log
jq -r 'select(.host_id == "proxy-12") | [.time_local, .remote_addr, .status] | @tsv' /opt/npmpro/nginx/logs/access.log
jq -r 'select((.request_time|tonumber) > 1) | .request' /opt/npmpro/nginx/logs/access.log
```

The JSON format needs the parser `TheBlackBush/npmpro-logs`. The collection `TheBlackBush/npmpro` ([Add the CrowdSec container](CrowdSec-Install#1-add-the-crowdsec-container)) installs it, and the [acquisition file](CrowdSec-Install#4-create-the-acquisition-file) selects it with `type: npmpro`. Use that file for both formats. For a setup with the old log type, see [CrowdSec set up with the old log type](Upgrading-from-NPMplus#crowdsec-set-up-with-the-old-log-type).

The parser reads classic lines, JSON lines, and a file that switches from one format to the other. From the error log it reads only the rate-limit lines (`limiting requests, excess`), so a failed basic auth counts once, from the 401 in the access log. From `tls.log` it reads only the handshake lines, see [TLS handshake log](CrowdSec-TLS-handshake-log#tls-handshake-log). The other error log lines show as "unparsed" in `cscli metrics`, which is expected.

The NPMpro collection also brings four scenarios:

| Scenario | Bans |
|---|---|
| `TheBlackBush/npmpro-bad-requests` | A client whose requests get repeated 400 answers, or 444 from the default site: more than 10 in quick succession from one IP (the count drops by one every 10 seconds). |
| `TheBlackBush/npmpro-login-bf` | Failed sign-ins to the NPMpro admin UI on port 81 (401, 403 or 429 answers to the login): more than 5 from one IP (the count drops by one every 2 minutes). |
| `TheBlackBush/npmpro-tls-probe` | A client that fails the TLS handshake of the default site or the admin UI on purpose (rejected, old TLS version, no shared cipher, not TLS): more than 10 from one IP, HTTP/3 counted apart (the count drops by one every 30 seconds). Needs the [TLS handshake log](CrowdSec-TLS-handshake-log#tls-handshake-log). |
| `TheBlackBush/npmpro-stream-tls-probe` | A client whose connections to a TLS stream keep failing before the handshake ends (status 500): more than 15 to one stream (the count drops by one every 5 seconds), see [TLS streams](CrowdSec-TLS-handshake-log#tls-streams). |

There is no scenario for a flood of connections to a stream. Limit those with the connection limit on the stream's Advanced tab (see [Streams](Rate-limiting#streams)) or with a firewall (see [Firewall bouncer](CrowdSec#firewall-bouncer)).

### Local NPMpro items (older CrowdSec)

Use this only for CrowdSec older than 1.8.2: its version of the hub does not have the collection `TheBlackBush/npmpro`. CrowdSec needs internet access for it. The script installs the parser, the four scenarios and the alert context as local items, plus the hub items they need, and sets `type: npmpro` in the acquisition files. Run it from the Docker host, with the name of your CrowdSec container in place of `crowdsec`, then restart CrowdSec and check that `cscli parsers list` shows `TheBlackBush/npmpro-logs` as a local item. Run the script again to get a newer version of the items.

```sh
curl -fsSL https://raw.githubusercontent.com/TheBlackBush/NPMpro/develop/scripts/crowdsec-npmpro.sh | docker exec -i crowdsec sh
```

To switch to the hub collection, remove the local items and install the collection:

```sh
curl -fsSL https://raw.githubusercontent.com/TheBlackBush/NPMpro/develop/scripts/crowdsec-npmpro.sh | docker exec -i crowdsec sh -s -- --remove
docker exec crowdsec cscli collections install TheBlackBush/npmpro
docker restart crowdsec
```

### Host id

The host id names the NPMpro object that served a request. Its values:

| Host id | Meaning |
|---|---|
| `proxy-<id>` | A proxy host. `proxy-12` is the proxy host with id 12. |
| `redirection-<id>` | A redirection host. |
| `dead-<id>` | A 404 host. |
| `default` | The default site, also for the requests it closes without an answer (status 444). |
| `npmpro` | The admin UI. |
| `-` | A custom config, or a request that nginx refused before a host could handle it (for example a malformed request, status 400, or a request that timed out, status 408). |

The stream log has the stream id instead: `stream-<id>` for a stream, `-` otherwise.

The connection number ties a request to the error log. `$connection` is the number nginx gives the connection. An error log line of the same connection shows it as `*<number>`, so `*41` in the error log belongs to the connection `41` of the access log line above.
