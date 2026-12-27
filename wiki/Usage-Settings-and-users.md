# Usage: Settings and users

For administrators who set up NPMpro, its users and their permissions. Part of [Usage](Usage).

## Settings

Settings (administrators) has these pages: Landing pages, Authentication, Certificates & TLS, Network, nginx, Forward authentication, Logs & monitoring, GeoIP, Advanced, Backup and restore, Database and Environment. On phones and tablets the side menu is a select at the top of the page. The full table of fields, variables and when they apply is on the Configuration page: [Configuration](Configuration).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/settings-nginx-dark.png">
  <img alt="Settings, nginx, with a badge beside each setting telling when it applies" src="images/settings-nginx-light.png" width="720">
</picture>

- **A variable in `compose.yaml` wins** over the saved value and locks the field. The badge reads "Set by environment" and its tooltip names the variable, for example "Set by TRUST_IP"; an indirect lock gives its reason in the tooltip. Remove the variable and recreate the container to manage the field in the UI again.
- **Each field says when it applies** with a short badge beside its label: **Instant**, **Next certificate** (the next certificate you request or renew) or **nginx reload** (applied when you save: saving tests the config and reloads nginx). Hover a badge, focus it with the keyboard or tap it for the full sentence. If the nginx test fails on save, nothing is saved and the error is shown.
- **"Restart required" fields** (Time zone in Advanced, GoAccess report and GoAccess options in Logs & monitoring) are read when the container starts. After saving, the section lists them under "Restart the container to apply" until you run `docker restart npmpro`.
- **Environment** is read-only: the startup variables with their value or default, and the list of settings that a variable locks. Passwords, email addresses and keys are only shown as "set" or "not set". To change one, edit `compose.yaml` and recreate the container.
- **Landing pages** sets the default site and the pages visitors see for errors, maintenance, denied access and CrowdSec bans and captchas. A new default site is tested with nginx before it is saved; if the test fails, nothing is saved and the nginx error is in `docker logs npmpro`. See [Landing pages](Landing-pages).
- **nginx** holds the settings for all hosts: workers, logging, TLS for all hosts (turning TLS 1.2 or the NIST P curves off shuts out older browsers and clients) and modules. Saving tests the config and reloads nginx; if the test fails nothing is applied and the form shows the nginx message (for example when you turn off a module that a custom config still uses).
- **Backup and restore** and **Database** have their own pages: [Backup and restore](Backup-and-restore) and [Database](Database).

## Users and permissions

Under Users an administrator creates users with a name, an email address and an optional [username](Authentication#usernames), sets or resets their password, resets their MFA, revokes their sessions and sets their permissions: for each section (proxy hosts, redirection hosts, 404 hosts, streams, access lists, certificates) "Manage", "View Only" or "Hidden", and whether they see all items or only the ones they created.

Give **Manage** on Certificates only to people you trust with the network of the server: a user who manages certificates can save a self-hosted DNS provider endpoint (such as PowerDNS) and so make NPMpro call https addresses on your local network.

### Allowed Proxy Hosts

A user with the Item Visibility "Created Items Only" can also get single proxy hosts of other users. The field **Allowed Proxy Hosts** is under the Proxy Hosts choice in the permissions window. It shows only with "Created Items Only" and while proxy hosts are not hidden. Search by domain name and tick the hosts. A change works from the user's next request.

- The Proxy Hosts permission decides what the user may do with them: with "View Only" they look at the host, with "Manage" they change, disable or delete it, like their own hosts. The host keeps its owner.
- A certificate or access list of another user may sit on a host the user can open (an own host that an administrator set up, or an allowed host). It stays on the host and the user can keep it when saving. The user sees a certificate with its name, domain names, provider and dates, an access list with its name only, and the owner of an allowed host by name. They cannot put it on another host: a clone starts without it.
- In the certificate list, a certificate shows the hosts that use it by domain name only (a stream: by port) when the user cannot open the host.
- The user's own certificates and access lists can go on an allowed host and stay theirs. When you take the host off the list, first replace the user's own objects on it: access lists (also in its locations), the certificate and the client certificate CA. While such an access list or client certificate CA is on a host the user cannot open (the host is not their own and not on their list), the user cannot change or delete the list, or upload another CA file: the answer is "This access list is on a proxy host you cannot open. Ask an administrator to change it or to take it off the host." (and the same for a client certificate CA). An administrator can still change or replace them, and once the list or CA is off that host, or the host is on the user's list again, the owner can change it again. A server certificate is not limited: the user can still upload another one.
- Deleting a host, or taking a domain name off it, also deletes the DNS records that NPMpro created for that name through the host's DNS tab, whoever made them. A record NPMpro only adopted stays at the provider, and a delete that fails leaves an orphan in the Dynamic DNS list. The user cannot untick a name whose record belongs to another user's DNS credential.
- The list covers proxy hosts only. Monitoring, the live log, the audit log and the export of the list pages do not open with it.
- It has no effect for an administrator. Saving "All Items" or hidden proxy hosts empties it, and a deleted host leaves every list.
- The user's [API tokens](API-tokens-and-MCP) reach the same hosts, with the lower of the two permissions.

### Invitations

Instead of choosing a password for a new user, an administrator can invite them. In the new user window, the option **Send an invitation instead of setting a password** creates the user without a password and mails them a link.

- **Needed:** the mail server, a public URL and the switch **Invitations** (on by default), see [Notifications: Mail](Notifications-Mail#account-mails). Without one of them the option is not shown and the API refuses an invitation. The same holds while OIDC turns password sign-in off (see [Authentication](Authentication)).
- **The link** works once and for 72 hours. It opens a page that says "Welcome to NPMpro. Choose your password." The user sets the password and then signs in.
- **Invited** marks a user in the Users list who has not accepted yet. Until then they cannot sign in, except by OIDC, which ends the invitation.
- **If the mail is lost or the link ran out,** choose **Send invitation again** in the row menu. The new link replaces the old one. It is offered only for an invited user: one who has no password and is not linked to OIDC.
- **A link ends** when you turn **Invitations** off (it does not come back when you turn it on again: send the invitations again), when the user is disabled, deleted, gets a new email address or gets a password set by an administrator. `MAIL_INVITATIONS=false` ends the links at the next start, and so does a restore of the notification settings with Invitations off. While OIDC turns password sign-in off, the links already sent do not work.
- **When the mail server fails,** the user is still created and the window says so; use **Send invitation again** later.
- **Without an invitation,** a user has no password, so cannot sign in yet. Choose **Set Password** in the user's row menu to set one. When invitations are not offered, the new user window shows a note saying so, except while OIDC sign-in is on or password sign-in is off.

## Audit Logs

Audit Logs lists who created, updated, enabled, disabled or deleted which object, with filters for the user, the object type and the action. Each entry opens with its details. Backups, restores, scheduled backup runs (succeeded or failed) and database moves are listed too.

## OIDC sign-in

Settings, Authentication sets up sign-in with an OIDC provider. See [OIDC login](Authentication#oidc-login).

## Monitoring and GoAccess

The Monitoring page (administrators) shows traffic statistics, CrowdSec bans and the live log. Traffic statistics, GeoIP and the GoAccess report are switched on in Settings, Logs & monitoring and GeoIP. See [Monitoring](Monitoring), [GoAccess](Monitoring#goaccess) and [Hints for Your Privacy Policy](Privacy).

## Password and MFA reset

Locked out? See [If you are locked out](Authentication#if-you-are-locked-out).
