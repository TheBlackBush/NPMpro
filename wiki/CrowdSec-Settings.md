# CrowdSec: Settings

Part of [CrowdSec](CrowdSec).

## What each setting means

NPMpro writes its bouncer settings to `/data/npmpro/crowdsec.conf` (`/opt/npmpro/npmpro/crowdsec.conf` on the host, mode 600) from Settings, CrowdSec at every save and at every start. Never edit that file by hand: a hand edit is overwritten, so change the settings in the web UI. `/data/crowdsec/` holds no file NPMpro reads for the bouncer settings: besides the example pages `ban.html.example` and `captcha.html.example` and the kept `*.before-settings` files, only the files you add yourself, such as a TLS client certificate and key (see [TLS client authentication and AppSec](CrowdSec#tls-client-authentication-and-appsec)). At the first start after the update an old `/data/crowdsec/crowdsec.conf` written by NPMpro is removed; one you edited by hand is imported (when no settings are saved yet) and renamed to `crowdsec.conf.before-settings`, or is renamed with a warning and not used when settings are already saved. A `crowdsec.conf.local` overrides the settings and is not wanted anymore: remove it (the upgrade keeps your old one as `crowdsec.conf.local.before-settings`).

| Setting | Key in the file | Default | Meaning |
|---|---|---|---|
| Enable the bouncer | `ENABLED` | off | checks every request; applies on save |
| LAPI URL | `API_URL` | `http://127.0.0.1:8080` | the CrowdSec LAPI |
| API key | `API_KEY` | empty | the bouncer key from `cscli bouncers add`. Stored encrypted and never shown again; an empty field keeps the saved key, **Remove the saved key** deletes it |
| Authentication: TLS client certificate, client certificate file, client key file | `USE_TLS_AUTH`, `TLS_CLIENT_CERT`, `TLS_CLIENT_KEY` | key, no files | authenticate with a TLS client certificate instead of the API key; needs an `https://` LAPI URL, and both files must be under `/data/crowdsec/` and be unencrypted PEM files (see [TLS client authentication and AppSec](CrowdSec#tls-client-authentication-and-appsec)) |
| Verify TLS certificates | `SSL_VERIFY` | on | check the certificate of an `https://` LAPI or AppSec URL |
| Mode | `MODE` | live | live asks the LAPI per client IP and caches the answer for **Cache answers for** seconds (`CACHE_EXPIRATION`, default 1). Stream downloads all decisions every **Update every** seconds (`UPDATE_FREQUENCY`, default 10) and answers from memory |
| LAPI request timeout (Advanced) | `REQUEST_TIMEOUT` | 3000 | timeout for LAPI requests in milliseconds |
| Decision types | `BOUNCING_ON_TYPE` | all | which decision types are enforced: all, ban only or captcha only |
| Fallback remediation | `FALLBACK_REMEDIATION` | ban | what to do with a decision type the bouncer does not know: ban or captcha |
| Only scenarios containing, Ignore scenarios containing (Advanced) | `SCENARIOS_CONTAINING`, `SCENARIOS_NOT_CONTAINING` | empty | only enforce (or ignore) decisions whose scenario contains one of these comma-separated strings |
| Excluded paths (Advanced) | `EXCLUDE_LOCATION` | empty | comma-separated paths that are never checked, each starting with `/` |
| Check internal requests (Advanced) | `ENABLE_INTERNAL` | off | also check internal requests (for example after a rewrite) |
| Answer to a ban | `BAN_TEMPLATE_PATH`, `REDIRECT_LOCATION`, `RET_CODE` | ban page | **Ban page** shows the ban page of Landing pages (with an optional status code, 403 by default), **Redirect** sends banned visitors to a URL or a path of the same host, **Status code only** answers with a status code and no page. The choice decides which of the three keys are written |
| Ban page, Captcha page | `BAN_TEMPLATE_PATH`, `CAPTCHA_TEMPLATE_PATH` | set by NPMpro | chosen in Settings, Landing pages (the NPMpro pages or a custom page, see [Landing pages](Landing-pages)); NPMpro writes the two keys itself. The files `/data/crowdsec/ban.html` and `captcha.html` are no longer read |
| Captcha: Provider, Site key, Secret key | `CAPTCHA_PROVIDER`, `SITE_KEY`, `SECRET_KEY` | none | the captcha for decisions of type `captcha`: reCAPTCHA, hCaptcha or Cloudflare Turnstile, with the keys from that provider. The secret key is stored encrypted and never shown again |
| A solved captcha is valid for | `CAPTCHA_EXPIRATION` | 3600 | seconds a solved captcha stays valid |
| AppSec URL | `APPSEC_URL` | empty on new installs | the AppSec listener; empty turns AppSec off |
| When AppSec cannot be reached | `APPSEC_FAILURE_ACTION` | deny | **Deny the request** blocks every checked request while AppSec is down (every host, and the admin UI and with it the container health check unless the admin UI is on Bans only or Left out), **Let the request through** leaves them unchecked |
| AppSec connect, send and process timeout (Advanced) | `APPSEC_CONNECT_TIMEOUT`, `APPSEC_SEND_TIMEOUT`, `APPSEC_PROCESS_TIMEOUT` | empty | in milliseconds (empty: the defaults of the bouncer) |
| Always send to AppSec (Advanced) | `ALWAYS_SEND_TO_APPSEC` | off | also send requests of IPs that already have a decision to AppSec |
| Drop requests with an unreadable body (Advanced) | `APPSEC_DROP_UNREADABLE_BODY` | on | drop requests whose body cannot be read (HTTP/2 or HTTP/3 requests without a content-length header, or gRPC requests) instead of sending them to AppSec without a body |
| Admin UI and CrowdSec | not a bouncer key | Bans only on new installs and on installs moved from an old `crowdsec.conf`. An install that already had CrowdSec settings keeps its choice: Checked when it was never changed | **Checked like every host**: bans, captchas and AppSec; **Bans only**: bans and captchas, no AppSec; **Left out**: no check at all |

The `CACHE_SIZE`, `STREAM_REQUEST_TIMEOUT` and `CAPTCHA_RET_CODE` keys of the bouncer have no setting.

### Admin UI and CrowdSec

The admin UI port (`NPM_PORT`, 81 by default) has three choices:

| Choice | What NPMpro writes for the admin UI |
| --- | --- |
| Checked like every host | The bouncer (bans and captchas) and AppSec, as for every host. |
| Bans only | The bouncer, without AppSec. |
| Left out | Nothing: no bouncer and no AppSec. |

The ban check fails open. In live mode, when the LAPI does not answer, the bouncer lets the request through after up to **LAPI request timeout**, and then remembers "no decision" for that client IP for **Cache answers for** seconds before it asks again. Stream mode answers from the decisions it holds. So **Bans only** keeps the admin UI reachable while CrowdSec is down, and in live mode an IP waits for an unreachable LAPI at most once per **Cache answers for** period (a ban added in that time applies after it, at the latest).

The container health check makes one request every 30 seconds. With **Cache answers for** below 30 seconds, each check still waits up to **LAPI request timeout** once. In live mode with **Bans only**, keep **LAPI request timeout** under 10 seconds (10000 ms; Docker's health check timeout), raise **Cache answers for**, or use stream mode.

`TheBlackBush/npmpro-login-bf` bans an IP after failed sign-ins on any `NPM_PORT`. With **Bans only** (or **Checked like every host**) that ban now also closes the admin UI to that IP. See [Locked out of the admin UI](CrowdSec#locked-out-of-the-admin-ui).

The ban and captcha pages on the admin UI look as on every host, and the captcha can be solved there. The captcha page allows only the provider set in Captcha: Provider; with no provider set, a captcha decision shows the ban page, because the bouncer falls back to **Fallback remediation** (ban by default). The admin UI's own pages keep their strict content security policy.

Mind one case: if you moved the admin UI to port 80 or 443 with `NPM_PORT`, requests with an unknown Host header land in the admin server too. With **Bans only** they skip AppSec, with **Left out** they skip all of CrowdSec. Keep the admin UI on its own port if that matters to you.

### TLS client authentication and AppSec

AppSec authenticates with the API key, not with the TLS client certificate. With **TLS client certificate** as the authentication, the **API key** field therefore appears as soon as an **AppSec URL** is filled in, and it is required then (create the key with `cscli bouncers add`; the LAPI still uses the certificate). Without a key AppSec would answer every request with 401 and check nothing: with **Deny the request** every checked request on every host would be refused. Settings, CrowdSec therefore refuses to save an AppSec URL without a key. Settings that did not come through a save (a restore of a backup without secrets, an import, `CROWDSEC_APPSEC_URL`) can still have an AppSec URL without a key: then NPMpro keeps the bouncer off, so nothing is blocked (and nothing is checked). The stored settings stay as they are; the docker logs say `CrowdSec: AppSec has no API key, the bouncer stays off until the key is entered`, the startup block says "CrowdSec: off (AppSec has no API key, ...)" and Settings, CrowdSec shows a warning. Enter the API key in Settings, CrowdSec and save (or clear the AppSec URL), and the bouncer is on again.

### Environment variables

Saving Settings, CrowdSec and its connection test need a signed-in session: an [API token](API-tokens-and-MCP) is refused, because they send the stored API key to the URL they name.

These variables win over Settings, CrowdSec and lock their field there: `CROWDSEC_ENABLED` (`true` or `false`), `CROWDSEC_LAPI_URL`, `CROWDSEC_API_KEY`, `CROWDSEC_APPSEC_URL`. A value NPMpro cannot use (not `true`/`false`, not an http or https URL) is ignored and named in the startup log. A variable set to an empty value counts as unset: `CROWDSEC_APPSEC_URL=""` does not lock AppSec off, and the field stays editable. The other settings have no variable. `CROWDSEC_API_KEY_FILE` reads the API key from a file instead, see [Secrets from files](Configuration#secrets-from-files). See [Configuration](Configuration).

### If the bouncer file is broken

If `crowdsec.conf` is missing or cannot be read, or a TLS client certificate or key does not parse, NPMpro does not stop nginx: nginx starts with the bouncer off, with a line in the docker logs (`CrowdSec: ... the bouncer stays off until it is fixed`). A missing `crowdsec.conf` needs nothing from you: the backend writes it again from the settings at the same start and loads the bouncer, so the startup block says "CrowdSec: on". A TLS client certificate or key that is not set, missing or does not parse keeps the bouncer off: the startup block says "CrowdSec: off" and Settings, CrowdSec shows a warning naming the files. The stored settings stay as they are, and the bouncer comes back once the file is fixed (put the file back, then save the settings or restart NPMpro). A missing ban or captcha page is only a warning: the bouncer runs without that page.

### Captcha instead of a ban

The bouncer supports the captcha remediation. In Settings, CrowdSec choose the captcha **Provider** and enter the site key and secret key from reCAPTCHA, hCaptcha or Cloudflare Turnstile, then save. Decisions of type `captcha` show the captcha page instead of the ban page. Scenarios ban by default; a captcha decision comes from a CrowdSec profile that you change, or from `cscli decisions add --type captcha`. See the CrowdSec documentation on profiles.
