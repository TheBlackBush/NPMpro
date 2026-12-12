# Usage

## First sign-in

Open `https://<server-ip>:81` and create the admin account on the setup page (or sign in with `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD` if you set them on the first start). The dashboard shows your hosts and, for administrators, a short monitoring row.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/dashboard-dark.png">
  <img alt="The dashboard with host counts, the traffic summary and recent changes" src="images/dashboard-light.png" width="720">
</picture>

On the login page, **Sign in** becomes available once a valid email address and a password are entered. If you leave the email field with an address that is not valid, "Invalid email address" shows under it. In the two-factor step, **Verify** becomes available once a code is entered.

Your own account is one **Account** window, opened from the user menu (your avatar, top right) with its one **Account** entry. It has the parts **Profile**,
**Password**, **MFA** and **API tokens**, listed on the left (on a phone, the window opens on the part, and the back
arrow shows the list of parts). Each part saves on its own; edits in one part stay while you look at another, a dot
marks a part with unsaved changes, and closing the window asks before discarding them.

In the **MFA** part you can turn on two-factor authentication (TOTP, with one-time backup codes). Scripts and AI
assistants can use an API token from the **API tokens** part, see [API tokens and MCP](API-tokens-and-MCP).

Administrators edit another user in Settings, Users: **Edit** opens the same window with **Profile** (with the
**Administrator** and **Disabled** switches) and **Sign-in** (**Set Password**, **Reset MFA**, **Revoke sessions**,
**Unlink OIDC**, as in the row menu). **Edit** on your own row opens your own Account window.

## Hosts

Domain Names fields suggest your DNS domains and the names already in use; see [DNS](DNS).

- **Proxy hosts** forward a domain to a service (`http`, `https`, `grpc`, `grpcs`, or `path` to serve files or PHP from a folder). The Details tab holds the per-host switches under Options, such as forward authentication (Auth Request, see [Forward authentication](Forward-Authentication)), Disable Crowdsec Appsec (see [CrowdSec](CrowdSec-Protection#appsec-and-your-hosts)) and the buffering switches; the Advanced tab holds custom nginx config (only administrators can set or change it, other users see it read-only). Custom locations forward sub paths elsewhere. A proxy host or a location can forward to several servers with a balancing method (Add server on the Details tab, see [Load balancing](Load-balancing)). With `path`, users who are not administrators can only serve files from inside `/var/www`.
- **Redirection hosts** send visitors of a domain to another address with the HTTP code you choose.
- **404 hosts** answer a domain with a 404 page.
- **Streams** forward TCP or UDP ports (for example a game server or SSH), optionally with TLS from an NPMpro certificate. A new certificate requested from the stream form needs the DNS challenge. nginx only sends PROXY protocol v2 over UDP, so when UDP forwarding is on the form switches PROXY protocol v1 to v2, and a stream with both TCP and UDP then sends v2 on the TCP side as well. The incoming port is a port or a range of at most 1000 ports, and the ports NPMpro listens on (80, 443 and 81 by default) cannot be used by a stream. A stream can forward to several servers with a balancing method (Add server in the stream window, see [Load balancing](Load-balancing#streams)).
- Hosts can be put into groups to keep long lists tidy. Proxy, redirection and 404 hosts (and streams, as before) can have a one-line description, shown under the domain names in the list and found by the search. Every host type can also carry up to 10 tags (a tag has 1 to 32 letters, digits, spaces, "-", "_" or "."; "Prod" and "prod" are one tag). Click a tag in a list, or use the Tags filter, to show only the hosts that have all the picked tags; the search finds tags too.

The meaning of several options differs from nginx-proxy-manager, see [Comments on some buttons](Host-options). Websockets are always on.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/proxy-hosts-dark.png">
  <img alt="The Proxy Hosts list with status, TLS and access list per host" src="images/proxy-hosts-light.png" width="720">
</picture>

When you save a host, NPMpro first checks its certificates: the TLS certificate cannot be an mTLS CA ("An mTLS certificate can not be used as the SSL certificate"), the **mTLS Certificate** must be an mTLS CA certificate, and the certificate files must exist ("The certificate files are missing"). These checks run before a new certificate is requested, so a refused save leaves no unused certificate behind.

When NPMpro saves a host it tests the nginx config. If the test fails, the host gets a red "Config error" status (click it for the nginx message), and the rest of your hosts keep working. See [Troubleshooting](Troubleshooting#a-host-shows-offline-or-config-error).

Every host row has an edit button (a view button for users who may only view) next to the menu with the other actions.

A host list, Certificates, Access Lists, the stored backups and the Audit Logs show a bar above and below the list when it has more than 10 rows: "Showing x to y of z", a "Rows per page" choice (10, 25, 50, 75, 100) and the page buttons. The default is 25 rows per page, and 10 for the stored backups. The choice is remembered for each list in this browser. A search, a filter or a new sort goes back to page 1.

## Retry a failed host

A host whose nginx config failed a test shows the red "Config error" status (see [Troubleshooting](Troubleshooting#a-host-shows-offline-or-config-error)). Fix the cause first, then retry the config of the host:

- **Retry config** in the row menu of the host.
- **Retry** in the tooltip of its status.
- **Retry all** on the config errors tile of the dashboard, and in a list filtered by Config error.

A retry only writes the saved config of the host again and tests it with nginx. It changes nothing else: no setting is saved and no certificate is requested.

## Appearance and navigation

Open the user menu (your avatar, top right) and use **Appearance**:

- **Navigation:** **Top bar** (the default, a row of pages under the header) or **Sidebar**. The sidebar can collapse to icons; NPMpro remembers whether you collapsed it. Below 1024 px it shows as icons by itself, without changing what you saved: the sidebar button opens it for that visit, and a window of 1024 px or more uses your saved choice again.
- **Edit windows:** **Dialog** (a window in the middle of the page) or **Side sheet** (a panel that slides in from the right). The choice applies to every edit window.

Both choices are saved in your browser, so each browser or device keeps its own.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/proxy-host-dialog-dark.png">
  <img alt="A proxy host in an edit dialog" src="images/proxy-host-dialog-light.png" width="720">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/proxy-host-sheet-dark.png">
  <img alt="The same proxy host in a side sheet" src="images/proxy-host-sheet-light.png" width="720">
</picture>

The theme (**Light**, **Dark** or **System**, which follows the operating system) and the language are menus next to each other in the header (in the Sidebar layout, at the bottom of the sidebar), on the sign-in page as well.

**Search** in the header opens the command palette; so does `Ctrl+K` (`Cmd+K` on a Mac). Type to find a page, or, as an administrator, a Settings section, and press Enter to open it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/command-palette-dark.png">
  <img alt="The command palette listing pages" src="images/command-palette-light.png" width="720">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/appearance-menu-dark.png">
  <img alt="The Appearance part of the user menu" src="images/appearance-menu-light.png" width="720">
</picture>

## On a phone

On a narrow screen the menu button in the header opens the navigation. Edit windows fill the screen (whichever Edit windows choice you made), and lists such as the hosts become cards with the actions in a menu on each card.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/phone-dashboard-dark.png">
  <img alt="The dashboard on a phone" src="images/phone-dashboard-light.png" width="260">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/phone-proxy-hosts-dark.png">
  <img alt="The proxy host list as cards on a phone" src="images/phone-proxy-hosts-light.png" width="260">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/phone-menu-dark.png">
  <img alt="The navigation menu on a phone" src="images/phone-menu-light.png" width="260">
</picture>

## Saving forms

- **Save never stays unavailable without a reason.** While a field has an error, the button looks disabled and a red note next to it names the fields to fix ("Fix before saving: ..."); clicking it checks the whole form, marks every field to fix (also ones you have not visited yet) and goes to the first of them, on the earliest tab with an error, opening a closed card that holds it. Messages a window set itself (such as refused typed text or a server error) stay. When an edit form has no changes, the button is disabled and a grey note says "No changes to save". Errors show once you leave a field or try to save, so an empty form does not open full of red.
- **Unsaved changes are not lost by accident.** Closing a host, certificate, access list, DNS credential, user, permissions or backup schedule window with unsaved changes asks "You have unsaved changes. Close and discard them?". Leaving a Settings page with unsaved changes asks "You have unsaved changes. Leave and discard them?" first. Both questions open as a themed dialog in the page, not as a browser prompt.

## Certificates

Under Certificates you can request certificates from your ACME server (Let's Encrypt by default) or upload your own:

- **HTTP challenge:** the domain must point to NPMpro and port 80 must be reachable from the internet. The reachability check in the dialog tests this (it uses site24x7.com).
- **DNS challenge:** works without open ports and for wildcard certificates. Choose your DNS provider and a saved DNS credential. Credentials are saved once on the **DNS credentials** tab of the Certificates page (**Add DNS credential**) and reused by several certificates. Most providers have a form with one field per value; the others take the content of the provider's credentials file in **Credentials (INI)**. Secrets are never shown again: when you edit a credential, leave a secret empty to keep the saved value. A credential still used by certificates cannot be deleted or switched to another provider, and **Change DNS credential** on a certificate picks another one. They are stored encrypted with the instance key, the file `/data/npmpro/secret.key` (or the variable `SECRET_KEY`), which also encrypts the OIDC client secret, the MaxMind license key and the key behind the unique visitor hashes. Keep it with your backups: without it saved DNS credentials, the client secret and the license key have to be entered again. See [Instance key](Instance-key#the-instance-key).
- **Domains:** the **Domains** tab lists the DNS domains of your DNS credentials. See [DNS](DNS).
- **Custom certificates:** upload a certificate and key (keys protected with a passphrase are not supported). A custom certificate can be replaced later.

Certificates renew automatically; the renewal check interval, key type and size, ACME profile and OCSP options are in Settings, Certificates & TLS.

A certificate shows as **expiring soon** when less time is left than the warning days (Settings, Certificates & TLS, Warn before expiry, 14 by default). The window is never more than a third of the certificate's lifetime, so a short-lived certificate is not expiring soon from the day it is issued. An expired certificate is shown as expired.

**Settings, Certificates, ACME account** shows the connection to the certificate authority (CA) for new certificates: Connected (with the date and email), Waiting (the CA could not be reached yet, it connects at the next certificate request), Failed (with the CA's message) or Not connected. **Change** (or **Connect**) opens a window where you choose the CA, the email and the EAB keys; **Connect** registers the account, and a CA that cannot be reached can be saved anyway. **Try again** retries. Changing the CA shows a note in the window: certificates already issued stay with their CA until they are re-issued. **Replace account**, a button next to **Change**, registers a new account at the same CA and moves its certificates to it, for a leaked key or a new EAB key; keep the old account unless its key leaked, because it can still revoke what it issued. Replace account does not use the `ACME_EAB_KID` and `ACME_EAB_HMAC_KEY` variables: the first registration used that pair and a CA accepts a pair only once, so the window asks for a new pair. A replace waits for a running request or renewal of that CA, and they wait for it. The `ACME_SERVER`, `ACME_EMAIL`, `ACME_EAB_KID` and `ACME_EAB_HMAC_KEY` variables set the account and lock its fields.

**Other CAs** is a list under the main connection on the same card. **Add a CA** opens the same Connect window for a further CA; each row shows that CA's status with its buttons: **Change**, **Try again** or **Replace account**, and **Remove**. **Remove** is refused while the instance or a certificate uses the CA; the account stays at the CA and its files stay on disk. A removed CA stays removed after a restart until it is added again; adding it again uses the kept account. A restore follows the backup: a runtime settings backup carries the list of removed CAs, and a certificates backup that holds the CA's account brings the CA back. Only administrators add, change or remove CAs.

Each certificate is requested from the certificate authority chosen in its window: the instance CA (marked "default") or another CA an administrator added under **Other CAs**; anyone who may manage certificates can choose among them. A CA that is not connected yet is marked "Not connected yet" and connects at the request. The Certificates list shows each certificate's CA in the **CA** column. **Re-issue** in a certificate's menu requests it again from another CA under the same name; if that fails, the current certificate stays. After a successful re-issue the old certificate is revoked at its old CA, except on a re-issue to Let's Encrypt (staging): that is a test CA whose certificates browsers do not trust, so the window warns and the old certificate is kept valid. Only Let's Encrypt (staging) counts as a test CA: Certbot refuses to replace a valid certificate with one from another CA whose URL contains "staging". Renewals keep using the CA that issued the certificate.

**Edit** on an ACME certificate (the edit button of its row) changes its domain names. The certificate is requested again under the same entry, so it counts toward the CA's rate limits, and the hosts keep using it. **Save** stays disabled until the names change. If hosts use this certificate with names the new list does not cover, the window warns "Hosts use these names, but the new list does not cover them" and lists them. If the CA does not issue the certificate, the certificate and its names stay as they were and the CA's message is shown. Edits, re-issues, a **Renew** and a delete of one certificate run one after another: an edit saved while a re-issue of the same certificate runs waits for it and then starts from its result (the names at the CA the re-issue moved it to). Edit on a custom certificate replaces its files instead.

## Access lists

Access lists combine basic auth users and allow/deny rules for IP addresses or ranges. A host or location can use several access lists; they are evaluated top-down in the order shown in the UI, and "Satisfy Any" and "Pass Auth to Upstream" only apply when set on the first one. Each IP rule can have a comment ("Comment (optional)") to remember why it is there. The Countries tab allows or blocks visitors by country: a list with country rules shows a badge in the table, and the rules need a GeoIP country database to take effect, see [Security](Security-Geoblocking#geoblocking). See [Host options](Host-options#access-lists).

When you save an access list:

- each username can be used only once ("Authorization Usernames must be unique")
- a rule for `all` can only be the last rule, because nginx stops at the first matching rule and an earlier `allow all` would open the whole list ("An "all" Access Rule can only be the last rule")
- rule rows without an address are left out

With CrowdSec enabled, banned IPs get the ban page before the access list asks for a password, see [CrowdSec](CrowdSec-Protection#access-lists-and-forward-authentication).

## Settings

Settings (administrators) has these pages: Landing pages, Authentication, Certificates & TLS, Network, nginx, Forward authentication, Logs & monitoring, GeoIP, Advanced, Backup and restore, Database and Environment. On phones and tablets the side menu is a select at the top of the page.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/settings-nginx-dark.png">
  <img alt="Settings, nginx, with a badge beside each setting telling when it applies" src="images/settings-nginx-light.png" width="720">
</picture>

- **A variable in `compose.yaml` wins** over the saved value and locks the field. The badge reads "Set by environment" and its tooltip names the variable, for example "Set by TRUST_IP"; an indirect lock keeps its own wording and its tooltip gives the reason ("Follows ACME_KEY_SIZE": `ACME_KEY_SIZE` set alone is an ECDSA curve, so the key type stays ECDSA, and an RSA size needs `ACME_KEY_TYPE=rsa` too; "Required by GOA"). Remove the variable and recreate the container to manage the field in the UI again.
- **Each field says when it applies** with a short badge beside its label (or at the bottom of the setting when it does not fit): **Instant** (applies immediately), **Next certificate** (applies to the next certificate you request or renew) or **nginx reload** (applied when you save: saving tests the config and reloads nginx). Hover a badge, focus it with the keyboard or tap it on a touch screen for the full sentence. If the nginx test fails on save, nothing is saved and the error is shown.
- **"Restart required" fields** (Time zone in Advanced, GoAccess report and GoAccess options in Logs & monitoring) are read when the container starts. After saving, the section lists them under "Restart the container to apply" until you run `docker restart npmpro`.
- **Environment** is read-only: the startup variables (ports, bindings, users, nginx and TLS switches, modules and PHP, database and first start) with their value or default, and the list of settings that a variable locks. Passwords, email addresses and keys are only shown as "set" or "not set". To change one, edit `compose.yaml` and recreate the container.

- **Landing pages** sets the default site (what nginx answers for a domain that no host uses: **Congratulations Page**, **404 Page**, **No Response (444)**, **Redirect** or **Custom HTML**) and the pages visitors see for errors, maintenance, denied access and CrowdSec bans and captchas. A new default site is tested with nginx before it is saved; if the test fails, nothing is saved, the previous default site stays in place, and the nginx error is in `docker logs npmpro`. See [Landing pages](Landing-pages).
- **nginx** holds the nginx settings for all hosts. **Workers:** **Worker processes** (**Automatic (one per CPU thread)**, or a number), **Connections per worker**, **Worker shutdown timeout** and **Pin workers to CPUs** (**Off**, **Automatic** or **Custom CPUs** with a CPU list such as `16-19`). **Logging:** **Log file not found errors**. **TLS for all hosts:** **Allow TLS 1.2**, **Post-quantum key exchange only** (which turns TLS 1.2 and the NIST P curves off while it is on), **Allow the NIST P curves** and **Allow RSA PKCS#1 signatures**; turning TLS 1.2 or the P curves off shuts out older browsers and clients. **Modules:** njs, LDAP authentication, NTLM upstreams and virtual host traffic status. Saving tests the config and reloads nginx; if the test fails nothing is applied and the form shows the nginx message (for example when you turn off a module that a custom config still uses). Each field has its `NGINX_*` variable, which wins and locks the field as described above.
- **Backup and restore** and **Database** are described on their own pages: [Backup and restore](Backup-and-restore) and [Database](Database).

The full table of fields, variables and when they apply is on the Configuration page: [Configuration](Configuration).

## Monitoring

The Monitoring page (administrators) has a Traffic tab and a CrowdSec tab:

- **Traffic** needs Traffic statistics turned on in Settings, Logs & monitoring (or `TRAFFIC_STATS=true`; Write log files and GoAccess do not turn it on). NPMpro then counts requests, bytes and status classes per host from the access log, plus countries and networks when GeoIP databases exist. Visitor IPs and unique visitors are separate opt-in settings. Switching it off stops counting and keeps the stored statistics until they age out; tick "Also delete the stored statistics" in the dialog on saving to delete them at once.
- While traffic statistics are off and the CrowdSec bouncer is not configured, the Monitoring menu entry and the dashboard row are hidden, and `/monitoring` shows "Monitoring is off" with a link to the settings.
- **CrowdSec** shows the active bans once the CrowdSec bouncer is configured. The setup is described in [CrowdSec](CrowdSec).
- **GeoIP:** Settings, GeoIP chooses the provider: DB-IP Lite (the default, no account) or MaxMind GeoLite2 (a free account ID and license key). NPMpro downloads the databases itself and updates them automatically.

Details and the privacy notes: [Monitoring](Monitoring) and [Hints for Your Privacy Policy](Privacy).

## GoAccess

Turn on GoAccess report in Settings, Logs & monitoring and restart the container. The report opens under `/goaccess` of the web UI, for signed-in administrators. Its options (days kept, IP anonymization, query strings, operating system versions, host name lookups) are fields in the same block. See [GoAccess](Monitoring#goaccess).

## OIDC sign-in

Settings, Authentication sets up sign-in with an OIDC provider: issuer URL, client ID, client secret and redirect domain, then register the shown callback URL at your provider and enable it. Users can be created on their first sign-in, limited to allowed email domains, and password sign-in can be turned off. See [OIDC login](Authentication#oidc-login).

## Users and permissions

Under Users an administrator creates users, sets or resets their password, resets their MFA, revokes their sessions and sets their permissions: for each section (proxy hosts, redirection hosts, 404 hosts, streams, access lists, certificates) "Manage", "View Only" or "Hidden", and whether they see all items or only the ones they created.

### Invitations

Instead of choosing a password for a new user, an administrator can invite them. In the new user window, the option **Send an invitation instead of setting a password** (shown only when invitations are offered) creates the user without a password and mails them a link.

- Needed: the mail server, a public URL and the switch **Invitations** (on by default), see [Notifications](Notifications#account-mails). Without one of them the option is not shown and the API refuses an invitation.
- Invitations also need password sign-in: while OIDC turns password sign-in off (**Disable password login**, see [Authentication](Authentication)), the option and **Send invitation again** are not shown, the API refuses an invitation and the links still out stop working until password sign-in is on again.
- The link works once and for 72 hours. It opens a page that says "Welcome to NPMpro. Choose your password." The user sets the password and then signs in. Accepting sends no mail.
- A user who has not accepted yet is marked **Invited** in the Users list while invitations are offered. Until then they cannot sign in, except by OIDC, which ends the invitation, and cannot reset a password, because they have none.
- If the mail is lost or the link ran out, choose **Send invitation again** in the row menu. The new link replaces the old one. It is offered only for an invited user: one who has no password (and no other sign-in method) and is not linked to OIDC. When a link has run out, the page of the link says to ask an administrator for a new invitation.
- Turning **Invitations** off ends every invitation link that is still out, and turning it on again does not bring them back; send them again. The same holds for `MAIL_INVITATIONS=false` (the links end at the next start) and for a restore of the notification settings with Invitations off. A link also stops working when the user is disabled, deleted, gets a new email address or gets a password set by an administrator.
- When the mail server fails, the user is still created and the window says so; use **Send invitation again** later.

## Audit Logs

Audit Logs lists who created, updated, enabled, disabled or deleted which object, with filters for the user, the object type and the action. Each entry opens with its details. Backups, restores, scheduled backup runs (succeeded or failed) and database moves are listed too.

## Languages

The web UI is available in 13 languages: English, Deutsch, Español, Français, Italiano, 日本語, 한국어, Nederlands, Polski, Português (Europeu), Русский, Українська and 中文.

Choose the language with the languages button in the top bar (in the footer of the sidebar when you use the sidebar layout), or on the login and setup pages. The choice is stored in your browser (not in your account), and the page reloads in the new language. English is used until you choose another one.

NPMpro has its own 13 languages and asks the browser not to translate its pages. A browser translation changes the page behind NPMpro's back and broke it, so turn it off for NPMpro if your browser offers it anyway.

To fix or complete a translation, edit the files in [`frontend/translations`](https://github.com/TheBlackBush/NPMpro/tree/develop/frontend/translations) and open a pull request:

- `ui/<code>.json` holds the UI texts, with `ui/en.json` as the reference. Every language must have every key of `en.json`: the checks of a pull request fail when a key is missing or unknown.
- `help/<code>/*.md` holds the help texts that open from the forms. Every language needs every help file of `help/en` too.
- A new language also needs an entry in `lang-list.json` (its native name and flag). The [translations README](https://github.com/TheBlackBush/NPMpro/blob/develop/frontend/translations/README.md) has the details and the scripts that sort the files and list missing keys.

## Password and MFA reset

If you are locked out (only with the default SQLite database, not after a [database move](Database)):

```bash
docker exec -it npmpro password-reset.js USER_EMAIL [--disable-mfa]
```

The new password is read from stdin; leave it empty to keep the current one. `--disable-mfa` turns off two-factor authentication and deletes the backup codes of the user.
