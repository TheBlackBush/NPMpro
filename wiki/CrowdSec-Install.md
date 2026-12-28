# CrowdSec: Install

For administrators who run NPMpro with Docker Compose and want CrowdSec to ban attackers. After the seven steps and the checks, banned IPs get a ban page. Part of [CrowdSec](CrowdSec).

## 1. Add the CrowdSec container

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

- `COLLECTIONS=TheBlackBush/npmpro` installs everything the default setup needs from the CrowdSec hub: the parser for the NPMpro logs, the NPMpro scenarios, the generic HTTP scenarios and the AppSec rules. Nothing else goes into the variable.
- The last volume gives CrowdSec read-only access to the NPMpro logs, at the same path as on the host.
- The ports are published on `127.0.0.1` only, so the LAPI and AppSec are not reachable from your network.

Optional collections go into the same variable, separated by spaces (for example `COLLECTIONS=TheBlackBush/npmpro crowdsecurity/http-dos`):

| Collection | What it adds |
|---|---|
| [crowdsecurity/http-dos](https://app.crowdsec.net/hub/author/crowdsecurity/collections/http-dos) | detects HTTP DoS tools that the default HTTP scenarios miss; expect some false positives |
| [crowdsecurity/appsec-crs](https://app.crowdsec.net/hub/author/crowdsecurity/collections/appsec-crs) | the OWASP Core Rule Set for AppSec. It is loaded out-of-band: matching requests are not blocked, but an IP that triggers more than 5 rules gets banned. Also uncomment `crowdsecurity/crs` in [step 4](#4-create-the-acquisition-file) |
| [crowdsecurity/appsec-bot-challenge](https://app.crowdsec.net/hub/author/crowdsecurity/collections/appsec-bot-challenge) | bot detection: a short browser check before a visitor reaches the site. It needs one more step, see [Bot detection](CrowdSec-Bot-detection) |
| [crowdsecurity/http-extended-context](https://app.crowdsec.net/hub/author/crowdsecurity/collections/http-extended-context) | adds the attacked domain to the alert context, which is sent to CrowdSec if your engine is enrolled in the CrowdSec console |

Start it once, so that it creates its configuration in `/opt/crowdsec/conf`:

```bash
docker compose up -d crowdsec
docker logs crowdsec
```

## 2. Update the hub

The CrowdSec image can ship an outdated hub index, and with it an old or missing parser for the NPMpro logs. Update the hub index and all installed items, then restart CrowdSec:

```bash
docker exec crowdsec cscli hub update
docker exec crowdsec cscli hub upgrade
docker restart crowdsec
```

Run the two `cscli hub` commands again after pulling a new CrowdSec image, to get updated parsers, scenarios and AppSec rules.

## 3. Log files

Nothing to do now: NPMpro writes the log files while its bouncer is enabled ([step 7](#7-set-up-the-bouncer-in-npmpro)).

## 4. Create the acquisition file

The acquisition file tells CrowdSec which logs to read and starts the AppSec listener. Create `/opt/crowdsec/conf/acquis.d/npmpro.yaml` (create the `acquis.d` folder if it does not exist) with this content. Other CrowdSec pages refer to this file and do not repeat it.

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
#  - crowdsecurity/appsec-bot-* # only if you set up bot detection
#  - TheBlackBush/npmpro-bot-exempt # only after you added this rule
name: appsec
source: appsec
labels:
  type: appsec
```

- The first part reads the NPMpro logs. `type: npmpro` selects the parser of the collection, which reads the classic and the JSON log format. From the error log it reads only the rate-limit lines, and from `tls.log` only the handshake lines.
- `tls.log` exists only after the [TLS handshake log](CrowdSec-TLS-handshake-log) has been turned on once. CrowdSec does not wait for a listed file that is missing at its start: it logs `No matching files for pattern` and never reads the file when it appears later. Restart CrowdSec once after turning the setting on for the first time. Without the TLS handshake log, leave the line out or ignore the message.
- The second part (after `---`) starts the AppSec listener on port 7422 inside the CrowdSec container. `0.0.0.0` is correct here: step 1 publishes the port on `127.0.0.1` of the host only.
- Without AppSec, leave out everything from `---` on, and leave the AppSec URL empty in [step 7](#7-set-up-the-bouncer-in-npmpro).
- The `appsec-bot-*` line belongs to [Bot detection](CrowdSec-Bot-detection), the `npmpro-bot-exempt` line to [turning it off for one host](CrowdSec-Bot-detection#turn-it-off-for-one-host). CrowdSec does not start while a line names a configuration that is not installed, so test the file with `docker exec crowdsec crowdsec -t` before you restart (see [turning it off for one host](CrowdSec-Bot-detection#turn-it-off-for-one-host)).

## 5. Restart CrowdSec

```bash
docker restart crowdsec
docker logs crowdsec
```

The log should show that the AppSec component listens on `0.0.0.0:7422`. Errors in the acquisition file show up here too. `No matching files` for the NPMpro logs is normal on a first setup: the files appear in step 7, and CrowdSec reads them after the restart at its end.

New installs write the logs as JSON. An install from before keeps the classic format, which the collection reads too. Optional there: switch **Settings, Logs & monitoring, Log format** to **JSON** ([why and how](CrowdSec-Log-format#json-log-format-and-the-npmpro-parser)), then restart the NPMpro container once, so GoAccess reads the new format.

## 6. Create the bouncer key

```bash
docker exec crowdsec cscli bouncers add npmpro -o raw
```

The output is the API key. Copy it now: it is shown only once. If you lose it, run `docker exec crowdsec cscli bouncers delete npmpro` and add the bouncer again.

## 7. Set up the bouncer in NPMpro

Open **Settings, CrowdSec** in NPMpro:

1. Turn on **Enable the bouncer**.
2. **LAPI URL**: the LAPI as NPMpro sees it. With the compose file above it is `http://127.0.0.1:8080`.
3. **API key**: the key from [step 6](#6-create-the-bouncer-key).
4. **AppSec URL**: the AppSec listener from [step 4](#4-create-the-acquisition-file), `http://127.0.0.1:7422`. It starts empty (AppSec off); leave it empty if you did not set up AppSec.
5. **Admin UI and CrowdSec**: choose **Bans only** (recommended with AppSec). The other choices are in [CrowdSec: Settings](CrowdSec-Settings#admin-ui-and-crowdsec).
6. **Test connection** checks the form without saving. Then **Save**.

Saving checks the connection first: a wrong key or an unreachable LAPI or AppSec stops the save with the reason, and **Save anyway** saves all the same (for example while CrowdSec is not running yet). The settings apply at once with an nginx reload; NPMpro does not restart. The docker logs show `[Crowdsec] Initialisation done` after each save.

Now restart CrowdSec once more. On a first setup NPMpro creates the log files with this save, and CrowdSec never reads a file that was missing at its start:

```bash
docker restart crowdsec
```

**Save anyway** is refused when it would lock you out: AppSec fails, **When AppSec cannot be reached** is **Deny the request** and the admin UI is on **Checked like every host**. Fix the API key or the AppSec URL, set the failure action to **Let the request through**, or choose **Bans only** or **Left out** for **Admin UI and CrowdSec**. The last choice protects only the admin UI: your hosts stay blocked while AppSec fails with deny, so fix AppSec or the failure action as well.

## Check that it works

1. **The log is read:**
   ```bash
   docker exec crowdsec cscli metrics
   ```
   The acquisition table should list `/opt/npmpro/nginx/logs/access.log` with a growing number of lines read and parsed. "Lines parsed" should be close to "Lines read". If "Lines unparsed" grows instead, the parser is outdated: run the [hub update](#2-update-the-hub) again. Unparsed lines of `error.log` are normal: the parser reads only its rate-limit lines. If `access.log` is missing from the table, open one of your hosts, then restart CrowdSec as at the end of step 7. If nothing is parsed at all, check the `type` in the acquisition file.
2. **The bouncer is connected:**
   ```bash
   docker exec crowdsec cscli bouncers list
   ```
   The list should show the `npmpro` bouncer as valid.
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
6. **In the web UI:** the **CrowdSec** tab of the Monitoring page (administrators) lists the active bans and the connection state. A new ban can take up to a minute to appear. See [Monitoring](Monitoring).
7. **AppSec:** request a path that a virtual patch blocks on one of your proxy hosts, for example `https://app.example.com/.env` (a 404 host does not block it). With AppSec working the answer is 403 from NPMpro, and `docker exec crowdsec cscli metrics` shows the request in the AppSec tables. Repeated hits like this can get your IP banned, so test from the second device or delete the decision afterwards.

Next: [Settings](CrowdSec-Settings)
