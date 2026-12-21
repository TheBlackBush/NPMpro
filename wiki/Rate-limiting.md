# Rate limiting

For anyone who wants to limit how many requests a client may send to a host, or how many connections to a stream. Used by [Host options](Host-options) and [CrowdSec: Protection](CrowdSec-Protection#rate-limiting).

nginx counts the requests per client address (`limit_req`) and refuses or slows down the ones over the limit. It is set per host, for proxy hosts (and their custom locations), redirection hosts and 404 hosts. Streams have their own connection limit, see [Streams](#streams). The limit is off until you turn it on.

The client address is the one nginx sees after the trusted proxies are applied. Behind another proxy, load balancer or tunnel set Trusted proxy IPs (Settings, Network) first: otherwise every visitor shares the proxy's address and one limit hits all of them.

## Fields

Set the limit in the **Rate limit** card on the Advanced tab of the host window. The card starts closed, with a summary and the On/Off switch in its title. **More options** holds the lines from **Excess requests** on. Through the API and the MCP tools use the field names in the last column.

| In the window | Default | Range | Meaning | API field |
| --- | --- | --- | --- | --- |
| **Limit requests per client IP** (the switch) | Off | | Turns the limit on | `npmpro_rate_limit_enabled` |
| **Preset** | Normal | Relaxed, Normal, Strict, API | Fills in rate, unit, burst and excess handling, see [Presets](#presets). It shows **Custom** when the values match no preset | none |
| **Rate** | 10 | 1 to 10000 | Requests allowed per unit and client | `npmpro_rate_limit_rate` |
| **Unit** | per second | per second, per minute | The time unit of the rate | `npmpro_rate_limit_unit` (`s` or `m`) |
| **Burst** | 20 | 0 to 10000 | Requests above the rate that are still accepted at once (0 means none) | `npmpro_rate_limit_burst` |
| **Excess requests** | Serve at once | Serve at once, Delay after, Delay all | How requests inside the burst are handled, see [Excess modes](#excess-modes) | `npmpro_rate_limit_excess` (`nodelay`, `delay`, `delay_all`) |
| **Delay after** | 0 | 1 to the burst minus 1 | Only with **Delay after**: how many requests of the burst are served at once | `npmpro_rate_limit_delay` |
| **Status** | 429 | 429 or 503 | Status of a refused request | `npmpro_rate_limit_status` |
| **Count and log only** | Off | | The dry run: nothing is refused, see [Status and dry run](#status-and-dry-run) | `npmpro_rate_limit_dry_run` |
| **Exclusions** | Empty | At most 100 entries | One IP address or CIDR range per line that is never limited | `npmpro_rate_limit_exclude` |
| **Also limit private addresses** | Off | | Limits private and local addresses too | `npmpro_rate_limit_private` |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/rate-limit-card-dark.png">
  <img alt="The Rate limit card on the Advanced tab of a proxy host, open, with the preset, rate and burst, and More options open" src="images/rate-limit-card-light.png" width="720">
</picture>

When **Write log files** is off, an administrator sees a note that the limit lines go only to the container log.

## Excess modes

- **Serve at once** (`nodelay`): requests inside the burst are served at once. Only requests beyond the burst are refused.
- **Delay after** (`delay`): the first requests of the burst, as many as the delay, are served at once. The rest of the burst is slowed down to the rate. Beyond the burst requests are refused.
- **Delay all** (`delay_all`): every request above the rate is slowed down to the rate, up to the burst. Beyond the burst requests are refused.

Use **Serve at once** unless you know why clients should be slowed down instead of refused.

## Status and dry run

A refused request gets status 429 (Too Many Requests) or 503 (Service Unavailable). On a proxy host with an upstream error page set (see [Landing pages per host](Host-options#landing-pages-per-host)), a 503 shows that page. Redirection and 404 hosts show nginx's own page for a 503.

With dry run on, nothing is refused: requests over the limit are served and nginx writes the same error log line marked as a dry run. Use it to find a good rate before you enforce it. Dry run lines never trigger a CrowdSec ban, see [CrowdSec](CrowdSec-Protection#rate-limiting).

## Exclusions and private addresses

Addresses and ranges in the exclusions are never limited. A bad entry is refused on every save, also while the limit is off. An entry is saved as its network: `198.51.100.5/24` becomes `198.51.100.0/24`.

Private and local addresses are never limited by default. It is the same list as for country rules, see [Private and local addresses](Security-Geoblocking#private-and-local-addresses). Turn on **Also limit private addresses** to limit them too, for example to test from your own network.

## Custom locations

Each custom location of a proxy host has a **Rate limit** part with a **Limit** select (`npmpro_rate_limit_mode`):

- **Host's limit** (`host`, the default): the location uses the host's limit and shares the host's budget with the rest of the host.
- **Own limit** (`own`): the location has its own preset, rate, unit, burst, excess mode and delay (`npmpro_rate_limit_rate`, `_unit`, `_burst`, `_excess` and `_delay` on the location; the excess and delay are under **More options**). It replaces the host's limit there, with a budget of its own, and uses the host's status, dry run and exclusions.
- **No limit** (`off`): no limit in this location.

Location settings apply only while the host's limit is on. While it is off, the part says "Turn on the rate limit on the Advanced tab to limit this location".

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/rate-limit-location-dark.png">
  <img alt="The Rate limit part of a custom location, with the Limit select set to Own limit" src="images/rate-limit-location-light.png" width="720">
</picture>

## Presets

The window offers these presets; through the API set the values yourself. The delay is 0 except for the API preset.

| Preset | Rate | Burst | Excess |
| --- | --- | --- | --- |
| Relaxed | 50 r/s | 200 | `nodelay` |
| Normal | 10 r/s | 20 | `nodelay` |
| Strict | 2 r/s | 10 | `nodelay` |
| API | 5 r/s | 10 | `delay` after 5 (`npmpro_rate_limit_delay` 5) |

## What is never limited

The limit sits inside the host's main location and its custom locations only, so these are never limited:

- the certificate challenge (`/.well-known/acme-challenge/`), also a custom location that serves only the challenge unless it has its own limit
- landing pages and country refusal pages
- the helper paths of forward authentication
- the maintenance page
- the admin UI port

The redirect to https and the mTLS refusal come before the location and are not limited either.

## Memory

Each limited host uses 1 MB of shared memory in nginx, plus 1 MB for every location with its own limit: 100 limited hosts need 100 MB. One MB holds about 8,000 client addresses. When the zone is full, nginx drops the least recently used entries and those clients start with a fresh budget, so a host with more distinct clients limits less strictly.

## Your own limit_req

A `limit_req` in the advanced config of a host or a location applies as well. When several limits apply to a request, all of them must pass.

## Names in the log

Refused requests are written to the error log (`limiting requests, excess: ... by zone "npmpro_rl_proxy_5"`). The zone name is `npmpro_rl_<type>_<id>` with the host type (`proxy`, `redirection`, `dead`) and the host's id, and `npmpro_rl_<type>_<id>_loc_<n>` for a location with its own limit. A request that is only delayed is logged as `delaying request, excess: ...` (warning level), not as a refusal. See [Troubleshooting](Troubleshooting#visitors-get-429-too-many-requests). The limit is checked before the CrowdSec bouncer: a banned client over the limit gets the limit's 429 or 503 instead of the ban page, and is still refused. CrowdSec can ban clients that keep hitting a limit, see [CrowdSec: Protection](CrowdSec-Protection#rate-limiting).

## Streams

A stream has its own connection limit, not the request limit above. Set it in the **Connection limit** card on the Advanced tab of the stream. It counts the connections one client IP holds open at once, and a connection over the limit is closed (for UDP, the datagrams of a new session are dropped). It is off until you turn it on. Through the API, set `npmpro_rate_limit_enabled`, `npmpro_rate_limit_connections` (1 to 100000, default 10) and `npmpro_rate_limit_dry_run` on the stream.

- **Limit connections per client IP** (the switch in the card's title): turns the limit on.
- **Max connections per client IP:** the number of connections one client IP may hold at once. TCP connections and UDP sessions are counted apart, so a client has one count for TCP and another for UDP.
- **Count and log only:** the dry run. Nothing is closed; connections over the limit are logged as a dry run.

The stream sees the address of the client that connects to it, never `X-Forwarded-For`, so behind a TCP proxy or load balancer all clients share one address and one limit. Streams have no exclusion list.

A refused connection is logged as `limiting connections by zone "npmpro_rl_stream_<id>"` (in dry run `limiting connections, dry run, by zone ...`). No CrowdSec scenario reads the stream's lines, so a client over the limit is not banned. See [CrowdSec](CrowdSec-Protection#rate-limiting).

Each limited stream uses 1 MB of shared memory, which holds about 16,000 client addresses. The stream list shows a badge such as **20 conn** for a limited stream, with **dry run** when the dry run is on.
