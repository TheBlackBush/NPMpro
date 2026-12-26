# Landing pages

Landing pages are the pages NPMpro shows instead of a site: for unknown addresses, errors, maintenance, access denials and CrowdSec bans. All of them share one look, follow the visitor's browser language (13 languages, English as the fallback) and switch between light and dark with the visitor's system setting.

## The pages

| Page | Status | When |
|---|---|---|
| Default page | 200 | An address no host is set up for |
| Page not found | 404 | A 404 host, and a proxy host that chooses it for its 404 |
| Upstream error | 502, 503, 504 | The server behind a proxy host does not answer or sends one of these errors |
| Maintenance | 503 | A proxy host in maintenance mode |
| Certificate problem | 495 | Plain HTTP to a host that forces HTTPS while its certificate files are missing |
| Denied | 401, 403 | An access list turns a visitor away |
| CrowdSec ban | set in CrowdSec | A banned visitor |
| CrowdSec captcha | 200 | A visitor CrowdSec checks with a captcha |
| CrowdSec bot detection | 200 | While CrowdSec checks a visitor's browser |

## Settings, Landing pages

Settings, Landing pages (administrators) has four cards. Every page line has a dropdown and a **Preview** button, which opens the saved page in a new tab with sample values.

- **Default site:** the answer to a request that matches no host. Options: **Congratulations Page** (the default), **404 Page**, **No Response (444)**, **Redirect** (to an address you enter) and **Custom HTML** (your own page, with an optional status code).
- **Errors:** the Page not found, Upstream error, Maintenance and Certificate problem pages.
- **Access and security:** the Denied, CrowdSec ban, CrowdSec captcha and CrowdSec bot detection pages.
- **Page details:** **Visit time** sets how the Upstream error, Denied, CrowdSec ban and CrowdSec captcha pages show the time of the visit. The change applies on save, without a restart.

| Visit time | Shown as |
|---|---|
| **UTC** (default) | The time in UTC |
| **Visitor's local time** | `17. Nov. 2026, 19:53 MEZ` (the visitor's zone and the page's language) |
| **Visitor's local time and UTC** | `17. Nov. 2026, 19:53 MEZ (18:53 UTC)`; the UTC date is added when it is another day |

The time is always the server's; only the zone and the format come from the visitor's browser. Without JavaScript the pages show UTC.

Each line in Errors and in Access and security offers the NPMpro page of that line or **Custom page**. CrowdSec bot detection also offers **CrowdSec's own page**.

### Custom pages

A custom page is one HTML file, at most 1 MB, UTF-8, with its styles and images inside it (use data URLs for images). Paste it into the field or use **Upload .html**. Save before you preview. With MySQL or MariaDB, several large custom pages can exceed a low `max_allowed_packet` of the database server and the save is refused: raise it or keep the pages small.

A custom page can show a few values of the request with nginx's server side includes. Everything else in a `<!--# ... -->` command is refused when you save:

```html
<!DOCTYPE html>
<html>
<body>
  <h1>Error <!--# echo var="status" --></h1>
  <p>Host: <!--# echo var="host" --></p>
  <p>Your IP: <!--# echo var="remote_addr" --></p>
  <p><!--# config timefmt="%Y-%m-%d %H:%M UTC" --><!--# echo var="date_gmt" --></p>
</body>
</html>
```

The variables are `remote_addr`, `date_gmt`, `date_local`, `status` and `host`. `config timefmt` accepts `%Y %m %d %H %M %S %Z %A %b`.

## Per host

A host's own choice wins over the global pages. **Global setting** in a host follows Settings, Landing pages: changing a global page changes every host that uses it.

- **Proxy host, Pages tab** (between Locations and DNS):
  - **Maintenance mode** switch: every visitor of this host gets the maintenance page (503) instead of the site. The admin UI and other hosts are not affected, and Let's Encrypt's checks still work.
  - **Page not found**: **Global setting**, **Not found page**, **Custom page**, or **The site's own page** (the default).
  - **Upstream error**: **Global setting** (the default), **Site unavailable page**, **Custom page**, or **The upstream's own error**.
  - **Maintenance**: **Global setting**, **Maintenance page** or **Custom page**, for the page of maintenance mode.
- **404 host, Page:** **Global setting**, **Not found page** or **Custom page**.
- **Access list, Denied page:** **Global setting**, **Access denied page**, **Custom page** or **nginx's plain page**. It applies to every host and location the list is used on, and never on a host with forward authentication.
- Redirection hosts and streams have no pages.

### What the upstream error page replaces

With the upstream error page on (the default), nginx replaces the upstream's own 502, 503 and 504 answers with the page. An app that sends its own body with these codes (a maintenance page, JSON errors of an API) loses it: choose **The upstream's own error** for that host or location. An upstream's own 401 and 403 always pass through, and its own 404 does unless the host chooses a 404 page.

On a host or location with an access list (and so the denied page), the upstream's own 404 and 5xx answers pass through unchanged (nginx's own 502 and 504, when the upstream cannot be reached, still show the page). The denied page there also shows for other 403 answers of that host.

### Hosts with their own error handling

A host whose Advanced field has an `error_page` at server level keeps its own error handling and gets no landing page lines. A custom location with its own `error_page` in Advanced keeps it too.

### Maintenance mode, 404 hosts and CrowdSec

Maintenance mode and 404 hosts answer before the CrowdSec bouncer does, so a banned visitor sees the maintenance or the 404 page there. Other hosts show the ban page.

## The certificate problem page

A host with **Force HTTPS** whose certificate files are missing stays online, and plain HTTP shows the certificate problem page. HTTPS requests to that host fail in the TLS handshake, because there is no certificate to answer with, so no page can be shown there.

nginx sends this page with HTTP status 400 (the page itself shows 495). A custom certificate page that prints `status` shows 400.

## CrowdSec

Settings, CrowdSec decides how a ban is answered: a page, a redirect, or a status code (see [CrowdSec](CrowdSec)). Settings, Landing pages decides what the ban, captcha and bot detection pages look like. For the bot detection page and what a page of your own needs there, see [The page visitors see](CrowdSec-Bot-detection#the-page-visitors-see).

A custom captcha page needs the three placeholders of the bouncer and its form (it is sent when the visitor solves the captcha), otherwise a visitor cannot solve the captcha. The form must have the id `captcha-form`. A minimal example:

```html
<!DOCTYPE html>
<html>
<head>
  <script src="{{captcha_frontend_js}}" async defer></script>
</head>
<body>
  <h1>Please confirm you are human</h1>
  <form id="captcha-form" action="" method="POST">
    <div class="{{captcha_frontend_key}}" data-sitekey="{{captcha_site_key}}" data-callback="captchaCallback"></div>
  </form>
  <script>
    function captchaCallback() { document.getElementById("captcha-form").submit(); }
  </script>
</body>
</html>
```

`{{captcha_site_key}}`, `{{captcha_frontend_js}}` and `{{captcha_frontend_key}}` are filled in by the bouncer.

## Where the files are

NPMpro writes the page files under `/data/public/pages/` from the database whenever you save. Do not edit them: they are overwritten. They are not part of a backup (the settings and hosts hold the choices and custom pages); see [Backup and restore](Backup-and-restore).
