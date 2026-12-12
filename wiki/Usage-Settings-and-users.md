# Usage: Settings and users

Part of [Usage](Usage).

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

## OIDC sign-in

Settings, Authentication sets up sign-in with an OIDC provider: issuer URL, client ID, client secret and redirect domain, then register the shown callback URL at your provider and enable it. Users can be created on their first sign-in, limited to allowed email domains, and password sign-in can be turned off. See [OIDC login](Authentication#oidc-login).

## Monitoring

The Monitoring page (administrators) has a Traffic tab and a CrowdSec tab:

- **Traffic** needs Traffic statistics turned on in Settings, Logs & monitoring (or `TRAFFIC_STATS=true`; Write log files and GoAccess do not turn it on). NPMpro then counts requests, bytes and status classes per host from the access log, plus countries and networks when GeoIP databases exist. Visitor IPs and unique visitors are separate opt-in settings. Switching it off stops counting and keeps the stored statistics until they age out; tick "Also delete the stored statistics" in the dialog on saving to delete them at once.
- While traffic statistics are off and the CrowdSec bouncer is not configured, the Monitoring menu entry and the dashboard row are hidden, and `/monitoring` shows "Monitoring is off" with a link to the settings.
- **CrowdSec** shows the active bans once the CrowdSec bouncer is configured. The setup is described in [CrowdSec](CrowdSec).
- **GeoIP:** Settings, GeoIP chooses the provider: DB-IP Lite (the default, no account) or MaxMind GeoLite2 (a free account ID and license key). NPMpro downloads the databases itself and updates them automatically.

Details and the privacy notes: [Monitoring](Monitoring) and [Hints for Your Privacy Policy](Privacy).

## GoAccess

Turn on GoAccess report in Settings, Logs & monitoring and restart the container. The report opens under `/goaccess` of the web UI, for signed-in administrators. Its options (days kept, IP anonymization, query strings, operating system versions, host name lookups) are fields in the same block. See [GoAccess](Monitoring#goaccess).

## Password and MFA reset

If you are locked out (only with the default SQLite database, not after a [database move](Database)):

```bash
docker exec -it npmpro password-reset.js USER_EMAIL [--disable-mfa]
```

The new password is read from stdin; leave it empty to keep the current one. `--disable-mfa` turns off two-factor authentication and deletes the backup codes of the user.
