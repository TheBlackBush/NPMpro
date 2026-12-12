# CrowdSec: Settings

For administrators who run CrowdSec and want to tune what the bouncer does. Part of [CrowdSec](CrowdSec).

Change these in Settings, CrowdSec. NPMpro writes them to `/data/npmpro/crowdsec.conf` (`/opt/npmpro/npmpro/crowdsec.conf` on the host, mode 600) at every save and every start, so a hand edit of that file is lost. `/data/crowdsec/` holds only the example pages and your own files, such as a TLS client certificate and key. A `crowdsec.conf.local` there overrides the settings: remove it.

Saving the settings and the connection test need a signed-in session. An [API token](API-tokens-and-MCP) is refused, because both send the stored key to the URL they name.

## What each setting means

| Setting | Default | Meaning |
|---|---|---|
| Enable the bouncer | off | Checks every request. Applies on save. |
| LAPI URL | `http://127.0.0.1:8080` | The CrowdSec LAPI. |
| API key | empty | The bouncer key from `cscli bouncers add`. Stored encrypted, never shown again. An empty field keeps the saved key, **Remove the saved key** deletes it. |
| Authentication: TLS client certificate, client certificate file, client key file | key, no files | Authenticate with a TLS client certificate instead of the API key. Needs an `https://` LAPI URL. Both files must be unencrypted PEM files under `/data/crowdsec/` (see [TLS client authentication and AppSec](#tls-client-authentication-and-appsec)). |
| Verify TLS certificates | on | Check the certificate of an `https://` LAPI or AppSec URL. |
| Mode | live | Live asks the LAPI per client IP and keeps the answer for **Cache answers for** seconds (default 1). Stream downloads all decisions every **Update every** seconds (default 10) and answers from memory. |
| LAPI request timeout (Advanced) | 3000 | Timeout for LAPI requests in milliseconds. |
| Decision types | all | Which decision types are enforced: all, ban only or captcha only. |
| Fallback remediation | ban | What to do with a decision type the bouncer does not know: ban or captcha. |
| Only scenarios containing, Ignore scenarios containing (Advanced) | empty | Enforce only (or ignore) decisions whose scenario contains one of these comma-separated strings. |
| Excluded paths (Advanced) | empty | Comma-separated paths that are never checked, each starting with `/`. |
| Check internal requests (Advanced) | off | Also check internal requests (for example after a rewrite). |
| Answer to a ban | ban page | **Ban page** shows the ban page of Landing pages (with an optional status code, 403 by default). **Redirect** sends banned visitors to a URL or a path of the same host. **Status code only** answers with a status code and no page. |
| Ban page, Captcha page | NPMpro pages | Chosen in Settings, Landing pages (the NPMpro pages or a custom page, see [Landing pages](Landing-pages)). |
| Captcha: Provider, Site key, Secret key | none | The captcha for decisions of type `captcha`: reCAPTCHA, hCaptcha or Cloudflare Turnstile, with the keys from that provider. The secret key is stored encrypted and never shown again. |
| A solved captcha is valid for | 3600 | Seconds a solved captcha stays valid. |
| AppSec URL | empty | The AppSec listener. Empty turns AppSec off. |
| When AppSec cannot be reached | deny | **Deny the request** blocks every checked request while AppSec is down. That includes every host, and the admin UI (and with it the container health check) unless the admin UI is on Bans only or Left out. **Let the request through** leaves them unchecked. |
| AppSec connect, send and process timeout (Advanced) | empty | In milliseconds. Empty uses the defaults of the bouncer. |
| Always send to AppSec (Advanced) | off | Also send requests of IPs that already have a decision to AppSec. |
| Drop requests with an unreadable body (Advanced) | on | Drop requests whose body cannot be read (HTTP/2 or HTTP/3 requests without a content-length header, or gRPC requests) instead of sending them to AppSec without a body. |
| Admin UI and CrowdSec | Bans only<sup>1</sup> | **Checked like every host**: bans, captchas and AppSec. **Bans only**: bans and captchas, no AppSec. **Left out**: no check at all. See [Admin UI and CrowdSec](#admin-ui-and-crowdsec). |

<sup>1</sup> The default on new installs and on installs moved from a hand-edited `crowdsec.conf`. An install that already had CrowdSec settings keeps its choice, **Checked like every host** if it was never changed.

## Admin UI and CrowdSec

The admin UI port (`NPM_PORT`, 81 by default) has three choices, listed in the table above. **Bans only** (the default) is recommended: bans still apply to the admin UI, and AppSec never blocks your work there.

- The ban check fails open. In live mode, when the LAPI does not answer, the bouncer lets the request through after up to **LAPI request timeout**. It then remembers "no decision" for that IP for **Cache answers for** seconds. Stream mode answers from the decisions it holds.
- So **Bans only** keeps the admin UI reachable while CrowdSec is down.
- The container health check makes one request every 30 seconds. In live mode with **Bans only**, keep **LAPI request timeout** under 10 seconds (10000 ms, the health check timeout), raise **Cache answers for**, or use stream mode.
- `TheBlackBush/npmpro-login-bf` bans an IP after failed sign-ins. With **Bans only** or **Checked like every host** that ban also closes the admin UI to that IP: see [Locked out of the admin UI](CrowdSec-Troubleshooting#locked-out-of-the-admin-ui).
- The ban and captcha pages look as on every host, and the captcha can be solved there. It allows only the provider set in Captcha: Provider. With no provider set, a captcha decision shows the ban page (the **Fallback remediation**).
- With `NPM_PORT` set to 80 or 443, requests with an unknown Host header land in the admin server too. With **Bans only** they skip AppSec, with **Left out** they skip all of CrowdSec. Keep the admin UI on its own port if that matters to you.

## TLS client authentication and AppSec

AppSec authenticates with the API key, never with the TLS client certificate. With **TLS client certificate** as the authentication, the **API key** field appears as soon as an **AppSec URL** is filled in, and it is required. Create the key with `cscli bouncers add`. The LAPI still uses the certificate.

- Without a key AppSec answers every request with 401 and checks nothing, so **Deny the request** would refuse every checked request on every host. Settings, CrowdSec therefore refuses to save an AppSec URL without a key.
- Settings that did not come through a save (a restore of a backup without secrets, an import, `CROWDSEC_APPSEC_URL`) can still have an AppSec URL without a key. Then NPMpro keeps the bouncer off, so nothing is blocked, and Settings, CrowdSec shows a warning.
- Enter the API key and save, or clear the AppSec URL, and the bouncer is on again.

## Environment variables

These variables win over Settings, CrowdSec and lock their field there: `CROWDSEC_ENABLED` (`true` or `false`), `CROWDSEC_LAPI_URL`, `CROWDSEC_API_KEY` and `CROWDSEC_APPSEC_URL`. An unusable value is ignored and named in the startup log. A variable set to an empty value counts as unset. The other settings have no variable. `CROWDSEC_API_KEY_FILE` reads the API key from a file, see [Secrets from files](Configuration-Secrets-from-files#secrets-from-files). All variables are in [Configuration](Configuration).

## If the bouncer file is broken

NPMpro never stops nginx for a broken bouncer file. nginx starts with the bouncer off and the Docker log says `the bouncer stays off until it is fixed`.

- A missing `crowdsec.conf` needs nothing from you: the backend writes it again from the settings at the same start.
- A TLS client certificate or key that is not set, missing or unreadable keeps the bouncer off. Settings, CrowdSec shows a warning naming the files. Put the file back, then save the settings or restart NPMpro.
- A missing ban or captcha page is only a warning: the bouncer runs without that page.

## Captcha instead of a ban

In Settings, CrowdSec choose the captcha **Provider**, enter the site key and secret key, and save. Decisions of type `captcha` then show the captcha page instead of the ban page. Scenarios ban by default: a captcha decision comes from a CrowdSec profile that you change, or from `cscli decisions add --type captcha`. See the CrowdSec documentation on profiles.
