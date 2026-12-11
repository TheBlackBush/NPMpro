# CrowdSec

CrowdSec blocks IPs that attack your hosts. With NPMpro it works in three pieces:

- **The CrowdSec engine** (the Security Engine with its Local API, "LAPI") runs in its own container. It reads the NPMpro access log, detects attacks with scenarios (scans, brute force, known exploits) and decides which IPs to ban.
- **The bouncer** is built into NPMpro: a Lua module in nginx asks the LAPI about every client IP and answers banned IPs with a ban page (HTTP 403) instead of forwarding the request.
- **AppSec** (optional) is the web application firewall of CrowdSec. The bouncer sends each request to the AppSec listener of the engine, which blocks requests that match known attacks (for example virtual patches for known CVEs) before they reach your service. The compose and acquisition examples below turn on the AppSec listener, but the AppSec URL in Settings, CrowdSec starts empty on new installs, so AppSec is off until you set it.

The bouncer covers all HTTP traffic of nginx: proxy hosts, redirection hosts, 404 hosts, the default site and the web UI port. Streams (TCP/UDP) are not covered; use a firewall bouncer for them (see [Firewall bouncer](#firewall-bouncer)).

The paths below assume the default volumes: NPMpro data in `/opt/npmpro` and CrowdSec in `/opt/crowdsec` on the host. If you use other host paths, change them everywhere.

## Requirements

- NPMpro with `network_mode: host` (the default in `compose.yaml`). Then nginx sees the real client IPs and reaches the CrowdSec ports on `127.0.0.1`. Without host networking, the LAPI and AppSec ports must be reachable from inside the NPMpro container and you have to change the LAPI URL and the AppSec URL in step 7 to match.
- If NPMpro sits behind another proxy, CDN or tunnel, set up Trusted proxy IPs (or Trust Cloudflare) first, see [Troubleshooting](Troubleshooting#the-logs-show-the-wrong-client-ips). Otherwise CrowdSec bans the IP of that proxy.
- Write log files (step 3): CrowdSec reads `access.log` from the NPMpro data folder. NPMpro turns it on by itself while CrowdSec is enabled.
- The host ports 8080 (LAPI) and 7422 (AppSec) free on `127.0.0.1`. If something else uses 8080 there, for example NPMpro itself with `HTTP_PORT=8080`, publish the LAPI on another host port and use that port in the LAPI URL (Settings, CrowdSec).

## Firewall bouncer

The nginx bouncer blocks banned IPs at the HTTP level: nginx still accepts their connections and the TLS handshake. It is better to block as early as possible, so if you can, also install a firewall bouncer on the host: https://docs.crowdsec.net/u/bouncers/firewall. It drops the packets of banned IPs before they reach nginx, and it covers streams and other services too. Include the Docker iptables chains in its config (the `DOCKER-USER` chain), otherwise ports published by other containers are not covered. The nginx bouncer stays useful next to it for AppSec.

## Privacy

Unless you [turn off sharing](https://docs.crowdsec.net/docs/next/configuration/crowdsec_configuration/#sharing) in CrowdSec, the engine sends signals about detected attacks (including the attacking IPs and [this metadata](https://docs.crowdsec.net/docs/central_api/intro/#signal-meta-data)) to CrowdSec, and receives the community blocklist in return. Mention it in your privacy policy, see [Hints for Your Privacy Policy](Privacy). With `crowdsecurity/http-extended-context` and an enrolled engine, the attacked domain is sent too. With context sharing on (`cscli console status`, option `context`; `cscli console enroll` turns it on unless you pass `--disable context`), the alert context is sent with each alert too, and with it the request id of AppSec alerts. The id is random and only points to a line of your own access log; `cscli console disable context` keeps the context local. The TLS handshake log holds the IP of every client whose handshake failed or was rejected on the default site and the admin UI, also of clients that never reached a host.
