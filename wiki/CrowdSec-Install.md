# CrowdSec: Install

Part of [CrowdSec](CrowdSec).

## Setup step by step

### 1. Add the CrowdSec container

`compose.yaml` contains a commented `crowdsec` service. Uncomment it (remove the `#` at the start of each line of the service, keep the indentation) so it looks like this, and set `TZ`:

```yaml
  crowdsec:
    container_name: crowdsec
    restart: unless-stopped
    image: docker.io/crowdsecurity/crowdsec:latest
    pull_policy: always
    network_mode: bridge
    ports:
      - "127.0.0.1:7422:7422"
      - "127.0.0.1:8080:8080"
    environment:
      - "TZ=Europe/Berlin" # your time zone
      - "USE_WAL=true"
      - "COLLECTIONS=TheBlackBush/npmpro"
    volumes:
      - "/opt/crowdsec/conf:/etc/crowdsec"
      - "/opt/crowdsec/data:/var/lib/crowdsec/data"
      - "/opt/npmpro/nginx/logs:/opt/npmpro/nginx/logs:ro"
```

- `COLLECTIONS=TheBlackBush/npmpro` installs the NPMpro collection from the CrowdSec hub. It brings everything the default setup needs, so nothing else goes into the variable: the parser for the NPMpro logs (`TheBlackBush/npmpro-logs`, which reads the classic and the JSON format), the NPMpro scenarios (see [JSON log format and the NPMpro parser](CrowdSec-Log-format#json-log-format-and-the-npmpro-parser)), the alert context with the request id, the generic HTTP scenarios, `crowdsecurity/nginx-req-limit-exceeded` and the AppSec collections (virtual patching, generic rules, WordPress). The log type of the acquisition (step 4) is `npmpro`; the bouncer name keeps its original spelling, because it is a name on the CrowdSec hub.
- The last volume gives CrowdSec read-only access to the NPMpro logs, at the same path as on the host.
- The ports are only published on `127.0.0.1`, so the LAPI and AppSec are not reachable from your network.

Optional collections, added to the same variable separated by spaces (for example `COLLECTIONS=TheBlackBush/npmpro crowdsecurity/http-dos`):

| Collection | What it adds |
|---|---|
| [crowdsecurity/http-dos](https://app.crowdsec.net/hub/author/crowdsecurity/collections/http-dos) | detects HTTP DoS tools that the default HTTP scenarios miss; expect some false positives |
| [crowdsecurity/appsec-crs](https://app.crowdsec.net/hub/author/crowdsecurity/collections/appsec-crs) | the OWASP Core Rule Set for AppSec. It is loaded out-of-band: matching requests are not blocked, but an IP that triggers more than 5 rules gets banned. Also uncomment `crowdsecurity/crs` in step 4 |
| [crowdsecurity/http-extended-context](https://app.crowdsec.net/hub/author/crowdsecurity/collections/http-extended-context) | adds the attacked domain to the alert context, which is sent to CrowdSec if your engine is enrolled in the CrowdSec console |

Start it once, so that it creates its configuration in `/opt/crowdsec/conf`:

```bash
docker compose up -d crowdsec
docker logs crowdsec
```

### 2. Update the hub

The CrowdSec image can ship an outdated hub index, and with it an old or missing version of the parser for the NPMpro logs. Update the hub index and all installed collections, parsers and scenarios, then restart CrowdSec:

```bash
docker exec crowdsec cscli hub update
docker exec crowdsec cscli hub upgrade
docker restart crowdsec
```

Run the two `cscli hub` commands again from time to time (or after pulling a new CrowdSec image) to get updated parsers, scenarios and AppSec rules.

### 3. Log files (on by themselves)

Nothing to do here: once you enable CrowdSec in step 7 (Settings, CrowdSec, or `CROWDSEC_ENABLED=true`), **Write log files** (Settings, Logs & monitoring) is on and locked, with the badge "Required by CrowdSec" ("Required by CROWDSEC_ENABLED" when the variable enables it). `LOGROTATE` is no longer needed for CrowdSec. When CrowdSec is turned off, the switch unlocks with the value you saved earlier. If that value is off, nginx keeps writing the log files until the next container restart (or until you save Write log files on and then off).

nginx writes `/opt/npmpro/nginx/logs/access.log` (and `error.log` and `stream.log`), rotated daily.

### 4. Create the acquisition file

The acquisition file tells CrowdSec which logs to read and starts the AppSec listener. Create `/opt/crowdsec/conf/acquis.d/npmpro.yaml` (create the `acquis.d` folder if it does not exist) with this content:

```yaml
filenames:
  - /opt/npmpro/nginx/logs/access.log
  - /opt/npmpro/nginx/logs/error.log
  - /opt/npmpro/nginx/logs/stream.log
  - /opt/npmpro/nginx/logs/tls.log
labels:
  type: npmpro
---
listen_addr: 0.0.0.0:7422
appsec_configs:
  - crowdsecurity/appsec-default
#  - crowdsecurity/crs # only if you installed crowdsecurity/appsec-crs
#  - crowdsecurity/appsec-bot-* # only if you set up bot detection, see below
name: appsec
source: appsec
labels:
  type: appsec
```

- The first part reads the NPMpro logs. `type: npmpro` selects the parser of the collection, which reads the classic and the JSON log format. From the error log it reads only the rate-limit lines, and from `tls.log` only the handshake lines.
- `tls.log` is created the first time the [TLS handshake log](CrowdSec-TLS-handshake-log#tls-handshake-log) is turned on. CrowdSec does not wait for a listed file that is missing when it starts: it logs `No matching files for pattern` and does not read the file when it appears later. Restart CrowdSec once after turning the setting on for the first time. Without the TLS handshake log, leave the line out or ignore the message.
- The second part (after `---`) starts the AppSec listener on port 7422 inside the CrowdSec container. `0.0.0.0` is correct here: it is the address inside the container, and step 1 publishes the port on `127.0.0.1` of the host only.
- If you do not want AppSec, leave out everything from `---` on, and leave the AppSec URL empty in step 7.
- **An existing setup with `ZoeyVid/npmplus` and `type: npmplus`** keeps working for the classic log format: it reads `access.log` only, and cannot read the JSON format. To switch to the NPMpro collection: put `TheBlackBush/npmpro` in `COLLECTIONS` in place of `ZoeyVid/npmplus` (or run `docker exec crowdsec cscli collections install TheBlackBush/npmpro`), change `type: npmplus` to `type: npmpro` in the acquisition file (and add the other log files if you want them), then restart CrowdSec (`docker restart crowdsec`). A leftover `ZoeyVid/npmplus` does no harm: its parser reads only `type: npmplus`.

### 5. Restart CrowdSec

```bash
docker restart crowdsec
docker logs crowdsec
```

The log should show that the files of the first part (for example `/opt/npmpro/nginx/logs/access.log`) are read and that the AppSec component listens on `0.0.0.0:7422`. Errors in the acquisition file are shown here too.

Once CrowdSec reads the log with the NPMpro collection and `type: npmpro`, you can switch **Settings, Logs & monitoring, Log format** to **JSON** (see [JSON log format and the NPMpro parser](CrowdSec-Log-format#json-log-format-and-the-npmpro-parser)). Restart the NPMpro container once afterwards, so GoAccess reads the new format. The live log and the traffic statistics read both formats. Keep **Classic** while CrowdSec still uses `ZoeyVid/npmplus`.

### 6. Create the bouncer key

```bash
docker exec crowdsec cscli bouncers add npmpro
```

The output contains an API key. Copy it now: it is shown only once. (If you lose it, run `docker exec crowdsec cscli bouncers delete npmpro` and add the bouncer again.)

### 7. Set up the bouncer in NPMpro

Open **Settings, CrowdSec** in NPMpro:

1. Turn on **Enable the bouncer**.
2. **LAPI URL**: the LAPI as NPMpro sees it. With the compose file above it is `http://127.0.0.1:8080`.
3. **API key**: the key from step 6.
4. **AppSec URL**: the AppSec listener from step 4, `http://127.0.0.1:7422`. New installs start with it empty (AppSec off); leave it empty if you did not set up AppSec.
5. Set **Admin UI and CrowdSec**: **Bans only** (recommended with AppSec) applies bans and captchas to the admin UI but not AppSec, so an AppSec outage cannot lock you out; **Left out** skips CrowdSec on the admin UI completely.
6. **Test connection**, then **Save**.

Saving checks the connection first: a wrong key or an unreachable LAPI or AppSec stops the save with the reason, and **Save anyway** saves all the same (for example while CrowdSec is not running yet). The settings apply at once with an nginx reload; NPMpro does not restart. The docker logs show `[Crowdsec] Initialisation done` after each save, and the startup log has a CrowdSec block with the state and a connection check.

**Test connection** checks the values in the form without saving: one decisions request to the LAPI with the key (or the TLS client certificate) and, with an AppSec URL, one request to AppSec. It names the problem: key refused, cannot be reached, TLS error or an unexpected answer. A key field left empty uses the saved key.

## Check that it works

1. **The log is read:**
   ```bash
   docker exec crowdsec cscli metrics
   ```
   The acquisition table should list `/opt/npmpro/nginx/logs/access.log` with a growing number of lines read and parsed. "Lines parsed" should be close to "Lines read". If "Lines unparsed" grows instead, the parser is outdated: run the hub update of step 2 again. If the file is missing from the table or nothing is parsed at all, check the `type` in the acquisition file.
2. **The bouncer is connected:**
   ```bash
   docker exec crowdsec cscli bouncers list
   ```
   The `npmpro` bouncer should show a recent last pull. In `live` mode it first appears after a request has reached one of your hosts.
3. **A test ban:** find the public IP of a second device, for example a phone on mobile data, and ban it for 5 minutes:
   ```bash
   docker exec crowdsec cscli decisions add --ip 203.0.113.7 --duration 5m --reason "test ban"
   ```
   Open one of your hosts on that device: it shows the ban page. Remove the ban with:
   ```bash
   docker exec crowdsec cscli decisions delete --ip 203.0.113.7
   ```
   Do not ban the IP you manage the server from: the bouncer also protects the web UI port, so you would lock yourself out until the ban expires or you delete it with `cscli`.
4. **Optional, a real ban:** from the second device, request about 20 paths that do not exist on a 404 host of yours (for example `https://unused.example.com/test1` to `/test20`). This triggers the scenario `crowdsecurity/http-probing` and CrowdSec bans the device's IP (it shows up in `cscli decisions list` with that reason, and the device then gets the ban page). Delete the ban afterwards:
   ```bash
   docker exec crowdsec cscli decisions delete --ip 203.0.113.7
   ```
5. **The current bans:**
   ```bash
   docker exec crowdsec cscli decisions list
   ```
6. **In the web UI:** the Monitoring page (administrators) has a **CrowdSec** tab whenever Monitoring is available, that is while traffic statistics are on or the bouncer is configured. Without a configured bouncer the tab says "CrowdSec is not configured". Once the bouncer is enabled with a key, Monitoring appears in the menu even with traffic statistics off, the tab shows the bans and the dashboard shows an **Active bans** card. The tab lists the active bans (total, added in the last 24 hours, by reason, origin and type, a map and the newest bans) and the connection state. NPMpro reads the bans with the key from Settings, CrowdSec and polls the LAPI every 60 seconds, so a new ban can take up to a minute to appear. It is read-only and shows no alerts. See [Monitoring](Monitoring).
7. **AppSec:** request a path that a virtual patch blocks on one of your proxy hosts, for example `https://app.example.com/.env` (a 404 host does not block it). With AppSec working the answer is 403 from NPMpro, and `docker exec crowdsec cscli metrics` shows the request in the AppSec tables. Repeated hits like this can get your IP banned, so test from the second device or delete the decision afterwards.
