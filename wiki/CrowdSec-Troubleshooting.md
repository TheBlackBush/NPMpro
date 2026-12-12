# CrowdSec: Troubleshooting

For administrators whose hosts or the admin UI answer with an error, or whose bouncer shows no bans, after CrowdSec is set up. Part of [CrowdSec](CrowdSec).

## Locked out of the admin UI

Your own IP has a ban or captcha decision: with **Checked like every host** or **Bans only**, a ban closes the admin UI to that IP too, and so does a captcha that cannot be solved (for example with wrong captcha keys). The admin UI opens again within **Cache answers for** (live mode) or **Update every** (stream mode) after you delete the decision.

A decision from a blocklist (the community blocklist or a list you subscribed to in the CrowdSec console) comes back with the next pull. For a lasting exception, add your IP to an allowlist (CrowdSec 1.6.6 or newer) and then delete the decision:

```sh
docker exec crowdsec cscli allowlists create npmpro-admins -d "admin IPs"
docker exec crowdsec cscli allowlists add npmpro-admins <your IP>
```

CrowdSec then keeps that IP out of local decisions, blocklist pulls and AppSec blocks. On an older CrowdSec use a [whitelist parser](https://docs.crowdsec.net/docs/log_processor/whitelist/intro/) instead.

**What to do:** run `docker exec crowdsec cscli decisions list`, then `docker exec crowdsec cscli decisions delete --ip <your IP>`, and add the allowlist entry above. Without access to CrowdSec, set `CROWDSEC_ENABLED=false` on the NPMpro container and recreate it. Then, in Settings, CrowdSec, choose **Left out** for **Admin UI and CrowdSec** (or remove the decision or allowlist the IP as above), remove the variable and recreate the container again.

### If CrowdSec is down

AppSec fails when CrowdSec is down. With **When AppSec cannot be reached** on **Deny the request** and the admin UI on **Checked like every host**, that locks you out, and every host answers with 403 too (the AppSec URL is set but the listener does not run: the acquisition file has no AppSec part, CrowdSec is stopped, or the port is not published). **Let the request through** (`APPSEC_FAILURE_ACTION=passthrough`) lets requests through while AppSec is down, at the cost of no protection in that time.

- The healthcheck and local tools on the admin port are never checked by the bouncer. A request counts as local only when both the connection and the client address are the container's own (loopback or its own address). A tunnel or proxy inside the container (or on the host, with host networking) that forwards visitors to the admin UI must send a trusted X-Forwarded-For with the visitor's address, or its visitors are not checked by the bouncer.
- A missing key does not lock you out: NPMpro keeps the bouncer off until the key is entered (see [TLS client authentication and AppSec](CrowdSec-Settings#tls-client-authentication-and-appsec)). A bouncer config nginx rejects (for example a TLS client file that was deleted) never stops NPMpro from starting: the bouncer stays off and the startup log says why, see [If the bouncer file is broken](CrowdSec-Settings#if-the-bouncer-file-is-broken).

**What to do:** start CrowdSec again; the admin UI works at once. If that is not possible, set `CROWDSEC_ENABLED=false` on the NPMpro container and recreate it. Then choose **Bans only** or **Left out** for **Admin UI and CrowdSec** (this restores only the admin UI, not your hosts) and set the failure action to **Let the request through**, or fix AppSec. Fix the settings, remove the variable and recreate the container again. Or clear the AppSec URL in Settings, CrowdSec (a locked field: remove `CROWDSEC_APPSEC_URL` first).

### A key CrowdSec refuses

A key CrowdSec refuses never locks anyone out. When the LAPI refuses the key too (HTTP 401 or 403 to NPMpro's decisions poll, a save or **Test connection**), requests pass without bans and without the AppSec check. Settings, CrowdSec shows **API key refused by CrowdSec (HTTP 401)** (or 403), the dashboard shows a warning named **CrowdSec API key refused** (see [Troubleshooting](Troubleshooting#crowdsec-api-key-refused)), and nginx logs one AppSec line per minute.

- NPMpro checks the key again at each poll (once a minute) and the bouncer reads NPMpro's confirmation at most every 5 seconds, so a key fixed in CrowdSec is picked up without a save.

**What to do:** create a new key ([Create the bouncer key](CrowdSec-Install#6-create-the-bouncer-key)), enter it in Settings, CrowdSec and save.

### AppSec answers 401

AppSec also answers 401 when it cannot check the key with its LAPI (CrowdSec 1.6 after 200 ms, any version on an error answer of the LAPI). While the LAPI itself takes the key, NPMpro does not treat that 401 as a refused key. The request follows **When AppSec cannot be reached** (so **Deny the request** stays closed), Settings, CrowdSec shows **AppSec answered HTTP 401** and nginx logs `AppSec answered 401 without a refusal confirmed by the LAPI` once a minute. The same applies with **TLS client certificate** as the authentication, where the LAPI never sees the key. An AppSec answer 403 still follows the failure action.

**What to do:** check that CrowdSec and its LAPI run and answer quickly (`docker logs crowdsec`), then **Test connection** in Settings, CrowdSec.

## Every host answers with 403

- **AppSec is configured but not reachable.** The failure action **Deny the request** blocks everything. **What to do:** see [If CrowdSec is down](#if-crowdsec-is-down). Check `docker logs crowdsec` for the AppSec listener and that `127.0.0.1:7422` is published.
- **Your own IP has a ban or captcha decision.** **What to do:** see [Locked out of the admin UI](#locked-out-of-the-admin-ui). If CrowdSec bans the IP of a proxy in front of NPMpro, set Trusted proxy IPs (see [Requirements](CrowdSec#requirements)).
- **Uploads fail with 403** on a host that receives big files. **What to do:** turn on Disable Crowdsec Appsec for it (see [AppSec and your hosts](CrowdSec-Protection#appsec-and-your-hosts)).

## The bouncer does not connect

- Open **Settings, CrowdSec** and click **Test connection**. The check names the problem: key refused, cannot be reached, a TLS error or an unexpected answer, for the LAPI and for AppSec. The Status part shows whether nginx loaded the bouncer and when NPMpro last reached the LAPI.
- Look into `docker logs npmpro` for lines starting with `[Crowdsec]` and the CrowdSec block of the startup log. No `[Crowdsec] Initialisation done` after a save means nginx did not load the bouncer: the save shows the answer of nginx, and the `[Crowdsec]` error lines say why. The CrowdSec block is printed only when the container starts.
- The LAPI URL must be reachable from NPMpro. With `network_mode: host` and the compose file of [step 1](CrowdSec-Install#1-add-the-crowdsec-container) that is `http://127.0.0.1:8080`. Test it from the host with `curl http://127.0.0.1:8080/v1/decisions -H "X-Api-Key: <key>"`: a working key returns `null` or a list, a wrong key returns 403.
- A field that is greyed out is locked by an environment variable (see [Environment variables](CrowdSec-Settings#environment-variables)).

**What to do:** fix what **Test connection** names. For a wrong or deleted key, see [A key CrowdSec refuses](#a-key-crowdsec-refuses). If **Save anyway** is not offered, see [step 7](CrowdSec-Install#7-set-up-the-bouncer-in-npmpro).

## CrowdSec API key refused

CrowdSec no longer accepts the bouncer's API key, for example after `cscli bouncers delete npmpro`: the LAPI answers NPMpro's requests with HTTP 401 or 403. Settings, CrowdSec shows **API key refused by CrowdSec** with that status, the dashboard shows a warning named **CrowdSec API key refused**, and nginx logs one AppSec line per minute (`AppSec refused the API key (HTTP 401) and the LAPI refuses it too`). Requests pass without bans and without the AppSec check until the key is fixed; nothing is locked out.

If only AppSec answers 401 and the LAPI takes the key, Settings, CrowdSec shows **AppSec answered HTTP 401** instead, and nginx logs `AppSec answered 401 without a refusal confirmed by the LAPI`. AppSec could not check the key with its own LAPI (a slow, stopped or failing LAPI behind AppSec, or an AppSec that talks to another LAPI). Requests then follow **When AppSec cannot be reached**: with **Deny the request** they are refused. Check the AppSec and LAPI logs of CrowdSec (`docker logs crowdsec`), and that AppSec and the LAPI are the same CrowdSec.

Fix the key where NPMpro reads it:

- In Settings, CrowdSec: create a new key with `docker exec crowdsec cscli bouncers add npmpro`, enter it under **API key** and save. **Test connection** checks the key without saving.
- If `CROWDSEC_API_KEY` is set on the NPMpro container, it wins over the field: put the new key in the variable and recreate the container.

## The CrowdSec tab says "CrowdSec is not configured"

The tab needs the bouncer enabled and a LAPI URL and an API key (or TLS client authentication with a certificate and key) in Settings, CrowdSec. "CrowdSec could not be reached" means the settings are fine but the LAPI did not answer; NPMpro tries again every minute and shows the reason.

**What to do:** complete the settings, or start CrowdSec and wait a minute.

## No alerts and no bans

- Check that Write log files is on (CrowdSec turns it on by itself) and `/opt/npmpro/nginx/logs/access.log` grows.
- Check that the CrowdSec container mounts the log folder ([Add the CrowdSec container](CrowdSec-Install#1-add-the-crowdsec-container)) and that `cscli metrics` shows the file with parsed lines.
- "Lines unparsed" grows while "Lines parsed" stays at 0 or low: the parser is outdated.
- Normal traffic does not create bans. Use the test ban of [Check that it works](CrowdSec-Install#check-that-it-works) to check the bouncer.

**What to do:** for an outdated parser, run `docker exec crowdsec cscli hub update`, `docker exec crowdsec cscli hub upgrade` and `docker restart crowdsec` ([Update the hub](CrowdSec-Install#2-update-the-hub)).

## Logs

- NPMpro and the bouncer: `docker logs npmpro` (the nginx error log is always written there, and to `/opt/npmpro/nginx/logs/error.log` with Write log files on).
- CrowdSec: `docker logs crowdsec`, `docker exec crowdsec cscli metrics`, `docker exec crowdsec cscli alerts list`.

For the full picture of alerts, decisions and metrics, the companion project [CrowdSec Web UI](https://github.com/TheDuffman85/crowdsec-web-ui) is recommended.
