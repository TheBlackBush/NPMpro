# CrowdSec: TLS handshake log

For administrators who want CrowdSec to ban scanners and clients that fail the TLS handshake. Part of [CrowdSec](CrowdSec).

## TLS handshake log

Scanners such as nmap and testssl, and clients that try old TLS versions or weak ciphers, fail during the TLS handshake. nginx writes no access log line for them. The setting **TLS handshake log** (Settings, Logs & monitoring, or `NGINX_TLS_HANDSHAKE_LOG=true`) writes them to `/data/nginx/logs/tls.log` (`/opt/npmpro/nginx/logs/tls.log` on the host), so the scenario `TheBlackBush/npmpro-tls-probe` can ban them. It is off by default and needs the log files: Write log files on, or CrowdSec enabled, which keeps them on.

The file holds the handshakes that end in the default site (HTTPS and HTTP/3) and in the admin UI:

- Rejected handshakes: no host name (SNI) or one that is not yours. These need the default site **No Response (444)** (Settings, Landing pages): any other default site answers with the default certificate and logs nothing. The admin UI port always answers with its certificate, so it logs none.
- Old TLS versions (1.0 and 1.1), no shared cipher or signature algorithm, an ALPN protocol NPMpro does not offer.
- Plain HTTP sent to the HTTPS port without the name of one of your hosts, and data that starts like a TLS record but is not one.
- Connections closed during the handshake: written, never counted, since health checks and browsers do this too.

A failed handshake that names one of your hosts (for example TLS 1.0 sent to `app.example.com`) is handled by that host and is not in the file. TLS streams are covered by the stream log, see [TLS streams](#tls-streams).

With the PROXY protocol on the HTTPS port (`LISTEN_PROXY_PROTOCOL_HTTPS=true`, also set by `LISTEN_PROXY_PROTOCOL=true`), the setting stays off. nginx writes a failed handshake before it reads the client address from the PROXY header, so every line would name your load balancer, and a scan through it would ban the balancer and every client behind it.

While the setting is on, `tls.log` also holds the errors of the default site and the admin UI, and these two ignore an `error_log` of your own at the main or http level of a custom nginx file. Their errors still go to the Docker logs and `error.log`.

`tls.log` needs the parser `TheBlackBush/npmpro-logs` of the default setup. The [acquisition file](CrowdSec-Install#4-create-the-acquisition-file) already lists the file and says when to restart CrowdSec.

To check it, turn the setting on, set the default site to No Response (444), and run this eleven times from a second device (a probe without a host name):

```sh
openssl s_client -connect <NPMpro IP>:443 -noservername </dev/null
```

`docker exec crowdsec cscli decisions list` then shows a ban for `TheBlackBush/npmpro-tls-probe`. Remove it with `docker exec crowdsec cscli decisions delete --ip <IP>`.

### Ban length

CrowdSec sets how long a ban lasts in its profiles, not in the scenario: the default profile bans for 4 hours. To ban TLS probes for 5 minutes (both TLS scenarios: a stream health check that trips the stream one should not lock a client out for 4 hours), add this profile at the top of `/opt/crowdsec/conf/profiles.yaml` and restart CrowdSec. Profiles are separated by `---`, and the first profile that applies with `on_success: break` ends the evaluation, so this one must come before the default one:

```yaml
name: npmpro_tls_probe
filters:
  - Alert.Remediation == true && Alert.GetScope() == "Ip" && Alert.GetScenario() in ["TheBlackBush/npmpro-tls-probe", "TheBlackBush/npmpro-stream-tls-probe"]
decisions:
  - type: ban
    duration: 5m
on_success: break
---
```

### TLS streams

A stream with a certificate writes status 500 to `stream.log` when the TLS handshake fails or the client leaves before it ends. A failure of the upstream is 502. `TheBlackBush/npmpro-stream-tls-probe` counts the 500 lines per IP and stream: more than 15 in quick succession ban the IP (the count drops by one every 5 seconds). It needs no setting, only `stream.log` in the acquisition.

A TCP health check of a TLS stream also ends with status 500. One check every 5 seconds or less often from one IP never triggers the ban. Add a faster one to a CrowdSec allowlist (`cscli allowlists`, see [Locked out of the admin UI](CrowdSec-Troubleshooting#locked-out-of-the-admin-ui)).

### False bans

A TLS ban can hit clients that are not scanners:

- a shared IP (mobile network, company NAT) with one old device;
- old devices that retry TLS 1.0 or 1.1, and company TLS inspection proxies without TLS 1.2 ECDHE ciphers;
- uptime monitors, and your own `curl https://<IP>`, that connect without a host name to a default site set to 444;
- clients that keep calling a host name NPMpro no longer serves (a disabled, deleted or failing host), such as polling apps, webhook senders, calendar sync, and browsers that retry over HTTP/3;
- plain-HTTP monitors of the admin UI port (`http://<IP>:81`).

The count drops by one every 30 seconds, so any steady rate above one attempt per 30 seconds bans such a client from every host after a few minutes. Fix the client (turn the host back on, change its address, use `https://` for the admin UI), or allow its IP: `crowdsecurity/whitelists` already covers private ranges, and a CrowdSec allowlist covers the rest, see [Locked out of the admin UI](CrowdSec-Troubleshooting#locked-out-of-the-admin-ui). Keep the 5 minute profile above.
