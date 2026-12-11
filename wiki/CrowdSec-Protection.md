# CrowdSec: Protection

For administrators who run the bouncer and want to tune AppSec, bot detection and rate limits for their hosts, or to trace a blocked request. Part of [CrowdSec](CrowdSec).

## AppSec and your hosts

The AppSec checks each request with the headers the client sent. NPMpro rewrites the forwarding headers and removes the client's identity headers before the request reaches your host (see [Headers from clients](Security#headers-from-clients)), but the AppSec still gets the originals, so an attack hidden in one of them is inspected. A `server_rewrite_by_lua_block` (or `_file`) of your own in a server (the Advanced tab or a server-level file in `/data/custom_nginx`) replaces the one NPMpro uses for this, so the AppSec of that server sees the rewritten headers; one at http level (`http_top.conf`, `http.conf`) makes nginx refuse the config while the bouncer is on, because nginx allows only one there.

- **Request bodies are always buffered** on hosts and locations where AppSec is active, because AppSec needs the whole body. Turning on Disable Request Buffering therefore also turns on Disable Crowdsec Appsec for that host or location, and turning Disable Crowdsec Appsec off turns Disable Request Buffering off again. Response buffering is not affected.
- **AppSec blocks request bodies bigger than 10 MiB** by default. For hosts that receive bigger uploads (Nextcloud, photo libraries, backup targets) turn on **Disable Crowdsec Appsec**.
- **Where the option is:** in the proxy host dialog on the **Details** tab, under **Options**, the switch **Disable Crowdsec Appsec**. Each custom location has its own switch: open the location on the **Custom Locations** tab, its **Options** have the same switch. A custom location does not take over the switch of the host.
- The switch only turns off AppSec. Bans from the LAPI still apply to the host.
- Without an AppSec URL the switch does nothing.
- **The request id and the HTTP version.** With AppSec on, the request the bouncer sends to the AppSec carries three more headers, set for that request only, so the upstream still receives the request as before. A client that sends one of them has its value replaced in that request.
  - `X-Crowdsec-Appsec-Transaction-Id` carries the request's `$request_id`, the `request_id` field of the access log. CrowdSec uses it as the id of the AppSec request (`request_uuid`, `tx_id`).
  - `X-Npmpro-Request-Id` carries the same id as a normal request header, so the alert context below can put it into the alert. NPMpro removes it from every request it passes on (proxy hosts, custom locations, gRPC, PHP, forward authentication and the admin UI), so no upstream receives it, not even a value the client sent.
  - `X-Crowdsec-Appsec-Http-Version` carries the client's HTTP version (`10`, `11`, `20` or `30`). The AppSec rules see the client's version and not the bouncer's own, which may change which rules match a request over HTTP/2 or HTTP/3.

  Every other client header reaches the AppSec unchanged, including the client's own `X-Request-Id`, which the upstream receives too.
- **Your own proxy configs.** A `proxy_pass`, `grpc_pass` or `fastcgi_pass` of your own in a custom config (`/opt/npmpro/custom_nginx/`) or in the advanced config of a host does not include NPMpro's header files. Add `proxy_set_header X-Npmpro-Request-Id "";` (for `grpc_pass`: `grpc_set_header X-Npmpro-Request-Id "";`, for `fastcgi_pass`: `fastcgi_param HTTP_X_NPMPRO_REQUEST_ID "" if_not_empty;`) there, so a client cannot send that header through it.

### Find the request of an AppSec event

An alert raised by the AppSec carries the `request_id` of the blocked request in its context: the same id as the `request_id` field of the access log line. This needs CrowdSec 1.6.4 or newer and the alert context of the collection `TheBlackBush/npmpro`, which the default setup already has ([hub#2029](https://github.com/crowdsecurity/hub/pull/2029)). CrowdSec 1.6.3 and older refuse to start with this context (`unknown name req`), and with **When AppSec cannot be reached** on **Deny the request** a stopped CrowdSec blocks every checked request. Check `docker exec crowdsec cscli version` and update CrowdSec before you add the context or the collection.

With any other collection (for example `ZoeyVid/npmplus`), add the context by hand: create `contexts/npmpro.yaml` in CrowdSec's config folder (`/etc/crowdsec/contexts/npmpro.yaml` in the container, `/opt/crowdsec/conf/contexts/npmpro.yaml` on the host) with

```yaml
context:
  request_id:
    - "req.Method != '' ? req.Header.Get('X-Npmpro-Request-Id') : ''"
```

and restart CrowdSec (`docker restart crowdsec`). Delete this file again when you install the collection `TheBlackBush/npmpro`: a hand-made file with the same name can keep the hub version from being installed. Then:

```bash
docker exec crowdsec cscli alerts list
docker exec crowdsec cscli alerts inspect -d <alert id>
grep <request_id> /opt/npmpro/nginx/logs/access.log
```

`cscli alerts inspect -d` shows `request_id` in the Context table. `cscli alerts list -o json` has it in the alert's `meta` list, as a list of one id in a string (`{"key":"request_id","value":"[\"<id>\"]"}`). Alerts of the log scenarios (failed sign-ins, scans, bad requests) count many requests, so their Context has no `request_id`; each event inside such an alert carries the `request_id` of its own access log line, and `cscli alerts inspect -d` lists the events.

Without the alert context, search the access log for the client IP and the URI around the time of the alert:

```bash
grep '<client IP>' /opt/npmpro/nginx/logs/access.log | grep '<URI>'
```

Or turn on `log_level: debug` in the AppSec part of the [acquisition file](CrowdSec-Install#4-create-the-acquisition-file): each request the AppSec checks then logs `request_uuid=<id>` (the rule engine logs `tx_id=<id>`), which is the `request_id` of the access log line. Debug logging is verbose, so use it only while you look for a request:

```bash
docker logs crowdsec 2>&1 | grep request_uuid
grep <request_uuid> /opt/npmpro/nginx/logs/access.log
```

## Access lists and forward authentication

The bouncer runs before access lists and forward authentication. A banned IP gets the ban page instead of a password prompt, so it cannot keep guessing passwords, and an access list with **Satisfy Any** no longer lets a banned IP through with valid credentials or an allowed address. This has some side effects:

- **Uploads to protected hosts:** with AppSec on, request bodies to hosts behind an access list or forward authentication are read and sent to AppSec before the client has signed in. Set a `client_max_body_size` in the advanced config of such hosts, or turn on **Disable Crowdsec Appsec** there, if that matters to you.
- **Clients let in by an IP rule:** clients allowed by an IP rule of an access list with **Satisfy Any** are checked by CrowdSec too, including the bot detection challenge. Apps in your LAN that are not browsers may need a CrowdSec allowlist entry, or Disable Crowdsec Appsec on that host (which also turns off bot detection there).
- **LDAP:** `auth_ldap` from the advanced config still runs before the bouncer.
- **Custom Lua:** your own `access_by_lua` blocks in the advanced config run before allow/deny rules, basic auth and forward authentication while CrowdSec is enabled. They must not set `access_by_lua_no_postpone` themselves.

## Bot detection (optional)

Bot detection challenges every request without a valid cookie, so clients that cannot solve the challenge, such as mobile apps or API clients, are blocked. Use it only for hosts that are opened in a browser. Full documentation: https://doc.crowdsec.net/docs/next/appsec/bot_detection/enable. The short version:

1. Add `crowdsecurity/appsec-bot-challenge`, `crowdsecurity/appsec-bot-challenge-strict` or `crowdsecurity/appsec-bot-challenge-permissive` to the `COLLECTIONS` variable of the CrowdSec container, depending on the threshold you want, and run `docker compose up -d crowdsec`.
2. Uncomment `crowdsecurity/appsec-bot-*` in the [acquisition file](CrowdSec-Install#4-create-the-acquisition-file). The wildcard only matches the AppSec configs you actually installed.
3. Restart CrowdSec: `docker restart crowdsec`.

For hosts used by apps, turn on Disable Crowdsec Appsec (this also turns off bot detection there).

## Rate limiting

Set the limit on the host, see [Rate limiting per host](Host-options#rate-limiting). For every refused request nginx writes a `limiting requests, excess` line to the error log, which the [acquisition file](CrowdSec-Install#4-create-the-acquisition-file) already lists; an older acquisition file that lists only the access log needs the `error.log` line added. The scenario `crowdsecurity/nginx-req-limit-exceeded` from the collection bans a client after 6 refused requests in quick succession (a leaky bucket of capacity 5 that drains one request per minute). Lines of a host in dry run and lines of requests that were only delayed never match, so only enforced refusals count.

nginx writes the client IP itself, so bans cannot be forged. The request line however is written as the client sent it: a crafted one can put any value into `target_fqdn`, so do not build whitelists on the domain of an error log alert.

nginx checks the rate limit before the CrowdSec bouncer (`limit_req` runs in an earlier request phase than the bouncer's check). A banned client that is also over the limit therefore gets the 429 or 503 of the limit instead of the ban or captcha page, and AppSec never sees the requests the limit refused. Such a request is still refused: the limit is no way around a ban.

### Your own limit_req_zone

Write the limit yourself with `limit_req_zone` and `limit_req` in the advanced config of a host or in `/opt/npmpro/custom_nginx` for cases the host setting does not cover. The same scenario and the same error log line apply. Do not reuse the zone names `npmpro_rl_*` that NPMpro generates.
