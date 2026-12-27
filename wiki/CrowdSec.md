# CrowdSec

CrowdSec blocks IPs that attack your hosts: an engine in its own container finds the attackers, and a bouncer built into NPMpro refuses them.

New to it? Start with [Install](CrowdSec-Install).

| I want to... | Page |
|---|---|
| Install CrowdSec and check that it works | [CrowdSec: Install](CrowdSec-Install) |
| Change a bouncer setting, or understand one | [CrowdSec: Settings](CrowdSec-Settings) |
| Read the access log or write my own parser | [CrowdSec: Log format](CrowdSec-Log-format) |
| Ban clients that scan or probe the TLS port | [CrowdSec: TLS handshake log](CrowdSec-TLS-handshake-log) |
| Check visitors for bots, and choose the collection for it | [CrowdSec: Bot detection](CrowdSec-Bot-detection) |
| Protect hosts with AppSec or rate limits | [CrowdSec: Protection](CrowdSec-Protection) |
| Fix a problem | [CrowdSec: Troubleshooting](CrowdSec-Troubleshooting) |
| Get back into the admin UI after a ban | [Locked out of the admin UI](CrowdSec-Troubleshooting#locked-out-of-the-admin-ui) |

## The three pieces

- **The CrowdSec engine** (with its Local API, "LAPI") runs in its own container. It reads the NPMpro access log, detects attacks with scenarios (scans, brute force, known exploits) and decides which IPs to ban.
- **The bouncer** is built into NPMpro: a Lua module in nginx asks the LAPI about every client IP and answers banned IPs with a ban page (HTTP 403) instead of forwarding the request.
- **AppSec** (optional) is the web application firewall of CrowdSec. The bouncer sends each request to the AppSec listener of the engine, which blocks requests that match known attacks before they reach your service. The Install page starts the listener, but the AppSec URL in Settings, CrowdSec starts empty, so AppSec stays off until you set it.

The bouncer covers all HTTP traffic of nginx: proxy hosts, redirection hosts, 404 hosts, the default site and the web UI port. Streams (TCP/UDP) are not covered; use a [firewall bouncer](#firewall-bouncer) for them.

The pages assume the volumes `/opt/npmpro` (NPMpro data) and `/opt/crowdsec` (CrowdSec) on the host. With other host paths, change them everywhere.

## Requirements

- NPMpro with `network_mode: host` (the default in `compose.yaml`). Then nginx sees the real client IPs and reaches the CrowdSec ports on `127.0.0.1`. Without it, set the LAPI URL and AppSec URL in [Set up the bouncer in NPMpro](CrowdSec-Install#7-set-up-the-bouncer-in-npmpro) to addresses that the NPMpro container can reach.
- If NPMpro sits behind another proxy, CDN or tunnel, set up Trusted proxy IPs (or Trust Cloudflare) first, see [Troubleshooting](Troubleshooting#the-logs-show-the-wrong-client-ips). Otherwise CrowdSec bans the IP of that proxy.
- Log files: CrowdSec reads `access.log` from the NPMpro data folder. NPMpro writes it by itself while CrowdSec is enabled, see [Log files](CrowdSec-Install#3-log-files).
- The host ports 8080 (LAPI) and 7422 (AppSec) free on `127.0.0.1`. If NPMpro itself uses 8080 (`HTTP_PORT=8080`), publish the LAPI on another host port and use it in the LAPI URL.

## Firewall bouncer

The nginx bouncer blocks banned IPs at the HTTP level: nginx still accepts their connections and the TLS handshake. It is better to block as early as possible, so if you can, also install a firewall bouncer on the host: https://docs.crowdsec.net/u/bouncers/firewall. It drops their packets before they reach nginx and covers streams and other services too. Include the Docker iptables chains in its config (the `DOCKER-USER` chain), otherwise ports published by other containers are not covered. The nginx bouncer stays useful for AppSec.

## Privacy

CrowdSec shares data by default. Mention it in your privacy policy, see [Hints for Your Privacy Policy](Privacy).

- The engine sends signals about detected attacks (including the attacking IPs and [this metadata](https://docs.crowdsec.net/docs/central_api/intro/#signal-meta-data)) to CrowdSec, and receives the community blocklist in return. [Turn off sharing](https://docs.crowdsec.net/docs/next/configuration/crowdsec_configuration/#sharing) in CrowdSec to stop it.
- With `crowdsecurity/http-extended-context` and an enrolled engine, the attacked domain is sent too.
- With context sharing on, each alert carries its context, and AppSec alerts carry the request id. The id is random and only points to a line of your own access log. Check it with `cscli console status` (option `context`). `cscli console enroll` turns it on unless you pass `--disable context`, and `cscli console disable context` keeps the context local.
- The TLS handshake log holds the IP of every client whose handshake failed or was rejected on the default site and the admin UI, also of clients that never reached a host.
