# CrowdSec: Log format

Part of [CrowdSec](CrowdSec).

## Log format

NPMpro writes the access log (`access.log`) and the stream log (`stream.log`) in one line per request, or per stream session. The fields are separated by spaces. Text fields are in quotes. A value nginx does not have (for example the upstream status of a request without an upstream) is written as `-`, an empty one as nothing: the server port of a request over the internal unix socket is empty, and so is the quoted server name `""` of a request without a host name. The [acquisition file](CrowdSec-Install#4-create-the-acquisition-file) reads the access log. The parser of the collection, `TheBlackBush/npmpro-logs`, reads all fields. The older hub parser `ZoeyVid/npmplus-logs` reads only the fields up to the remote user (the time, host, client IP, request, status, referer, user agent and remote user), so it gives no port, TLS or cache values.

The new fields come at the end of each line, so a parser that reads the start of a line keeps working. The hub item `ZoeyVid/npmplus-logs` is such a parser.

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

The last six fields (server name, host id, request id, connection, upstream status and upstream response time) are new.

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

The stream id is new. It is `-` when the server does not set one.

### JSON log format and the NPMpro parser

Settings, Logs & monitoring has a Log format setting (`NGINX_LOG_FORMAT`): **Classic** (the default) or **JSON**. Both formats hold the same fields in the same order. JSON writes one object per line with the field names of the tables above as keys (`time_local`, `host`, `remote_addr`, `request_time`, `request`, `status`, `bytes_sent`, `http_referer`, `http_user_agent`, `remote_user`, `sent_http_content_type`, `ssl_protocol`, `ssl_cipher`, `ssl_curve`, `upstream_cache_status`, `server_port`, `server_name`, `host_id`, `request_id`, `connection`, `upstream_status`, `upstream_response_time`; in `stream.log`: `time_local`, `server_port`, `remote_addr`, `protocol`, `ssl_preread_protocol`, `status`, `bytes_sent`, `bytes_received`, `session_time`, `stream_id`). Every value is a string, and `""` when empty, including numbers such as `status` and `request_time`: use `tonumber` for comparisons. The exceptions are `host_id` and `stream_id`: they are `-` when no id is set (for example on a malformed request that nginx refuses itself), as in the classic format, so look for `"-"`, not `""`. The time is `$time_local` and the request is the one `$request` field, as in the classic format.

```sh
jq -r 'select(.status == "404") | .request' /opt/npmpro/nginx/logs/access.log
jq -r 'select(.host_id == "proxy-12") | [.time_local, .remote_addr, .status] | @tsv' /opt/npmpro/nginx/logs/access.log
jq -r 'select((.request_time|tonumber) > 1) | .request' /opt/npmpro/nginx/logs/access.log
```

The JSON format needs the NPMpro parser `TheBlackBush/npmpro-logs`. It is part of the default setup: the collection `TheBlackBush/npmpro` ([Add the CrowdSec container](CrowdSec-Install#1-add-the-crowdsec-container)) installs it, and the [acquisition file](CrowdSec-Install#4-create-the-acquisition-file) uses it with `type: npmpro`. It has been on the CrowdSec hub since 2026-12-07 ([hub#2029](https://github.com/crowdsecurity/hub/pull/2029)). With the old setup (`ZoeyVid/npmplus` and `type: npmplus`), keep Log format on **Classic** or switch as described in [Create the acquisition file](CrowdSec-Install#4-create-the-acquisition-file). The [acquisition file](CrowdSec-Install#4-create-the-acquisition-file) is the one to use for both formats (the AppSec part stays as it is):

```yaml
filenames:
  - /opt/npmpro/nginx/logs/access.log
  - /opt/npmpro/nginx/logs/error.log
  - /opt/npmpro/nginx/logs/stream.log
  - /opt/npmpro/nginx/logs/tls.log
labels:
  type: npmpro
```

`tls.log` is created the first time the [TLS handshake log](CrowdSec-TLS-handshake-log#tls-handshake-log) is turned on. It stays on disk when the setting goes off: the daily rotation moves its old lines to the rotated files and deletes them after the number of rotations (Settings, Logs & monitoring), and the empty file is kept. CrowdSec does not wait for a listed file that is missing when it starts: it logs `No matching files for pattern` and does not read the file when it appears later. Restart CrowdSec once after turning the setting on for the first time.

The NPMpro parser reads the old and the new classic lines, JSON lines, and a file that switches from one format to the other. From the error log it reads only the rate-limit lines (`limiting requests, excess`), so `error.log` can be read without counting a failed basic auth twice: it counts once, from the 401 in the access log. From `tls.log` (the [TLS handshake log](CrowdSec-TLS-handshake-log#tls-handshake-log)) it reads only the handshake lines. The other error log lines show as "unparsed" in `cscli metrics`, which is expected.

The NPMpro collection also brings four scenarios:

| Scenario | Bans |
|---|---|
| `TheBlackBush/npmpro-bad-requests` | A client whose requests get repeated 400 answers, or 444 from the default site: more than 10 in quick succession from one IP (the count drops by one every 10 seconds). |
| `TheBlackBush/npmpro-login-bf` | Failed sign-ins to the NPMpro admin UI on port 81 (401, 403 or 429 answers to the login): more than 5 from one IP (the count drops by one every 2 minutes). |
| `TheBlackBush/npmpro-tls-probe` | A client that fails the TLS handshake of the default site or the admin UI on purpose (rejected, old TLS version, no shared cipher, not TLS): more than 10 from one IP, HTTP/3 counted apart (the count drops by one every 30 seconds). Needs the [TLS handshake log](CrowdSec-TLS-handshake-log#tls-handshake-log). |
| `TheBlackBush/npmpro-stream-tls-probe` | A client whose connections to a TLS stream keep failing before the handshake ends (status 500): more than 15 to one stream (the count drops by one every 5 seconds), see [TLS streams](CrowdSec-TLS-handshake-log#tls-streams). |

There is no scenario for a flood of connections to a stream: limit those with connection limits (nginx `limit_conn` for streams) or a firewall (see [Firewall bouncer](CrowdSec#firewall-bouncer)). A stream has its own connection limit on its Advanced tab (see [Streams](Host-options#streams)); its error log lines (`limiting connections by zone "npmpro_rl_stream_<id>"`) feed no scenario either.

### Local NPMpro items (without the hub)

Normally the collection `TheBlackBush/npmpro` comes from the CrowdSec hub ([Add the CrowdSec container](CrowdSec-Install#1-add-the-crowdsec-container)). This section is for setups that cannot reach the hub, or that installed the NPMpro items with the script `scripts/crowdsec-npmpro.sh` of this repository earlier. The script installs the parser, the four scenarios and the alert context as local items into your CrowdSec container, plus the hub items they need (`crowdsecurity/base-http-scenarios`, the AppSec collections, `crowdsecurity/wordpress` and `crowdsecurity/nginx-req-limit-exceeded`; those still come from the hub). It changes `type: npmplus` to `type: npmpro` in the acquisition files and checks the configuration with `crowdsec -t`. Run it from the Docker host, with the name of your CrowdSec container in place of `crowdsec`:

```sh
curl -fsSL https://raw.githubusercontent.com/TheBlackBush/NPMpro/develop/scripts/crowdsec-npmpro.sh | docker exec -i crowdsec sh
```

Then restart CrowdSec (`docker restart crowdsec`) and check with `docker exec crowdsec cscli parsers list` that `TheBlackBush/npmpro-logs` is there as a local item. Keep CrowdSec's config folder mounted from the host (`/opt/crowdsec/conf:/etc/crowdsec` in [Add the CrowdSec container](CrowdSec-Install#1-add-the-crowdsec-container)), or the local items are gone after an update of the container. A new version of the items comes with a new version of the script: run it again.

**Switch to the hub collection.** Remove the local items, install the collection and restart CrowdSec:

```sh
curl -fsSL https://raw.githubusercontent.com/TheBlackBush/NPMpro/develop/scripts/crowdsec-npmpro.sh | docker exec -i crowdsec sh -s -- --remove
docker exec crowdsec cscli collections install TheBlackBush/npmpro
docker restart crowdsec
```

The acquisition keeps `type: npmpro`, which the hub collection reads too. Put `TheBlackBush/npmpro` in `COLLECTIONS` (in place of `ZoeyVid/npmplus` or of the list of hub items the script showed), so the container keeps the collection when it is recreated.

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
