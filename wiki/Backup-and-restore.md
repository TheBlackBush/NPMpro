# Backup and restore

NPMpro saves your hosts, certificates, users and settings to a single `.npmpro` file and restores them on the same or another instance (SQLite, MySQL/MariaDB or Postgres). Copying the whole `/data` folder is not needed for it. You find it under Settings, Backup and restore; only administrators see it. This page has every detail.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/backup-dark.png">
  <img alt="Settings, Backup and restore" src="images/backup-light.png" width="720">
</picture>

## What a backup holds

- Hosts: proxy hosts (with their custom locations and access list links), redirection hosts, 404 hosts and streams
- Certificates: Let's Encrypt, custom and mTLS CA certificates with their files. ACME accounts are part of the certificates: the account files (their keys only in a backup with secrets) and NPMpro's record of each CA (server, email, state). EAB keys are never in a backup. An account restored from a backup without secrets registers again at the next certificate request; a CA that needs EAB then asks for its keys in the Connect window of Settings, Certificates, ACME account. A certificate keeps its CA in a backup; restored onto an instance without that CA's account, it registers one (or reports the missing EAB keys) at its next renewal. What a restore does with a removed CA: see [Usage: Certificates](Usage-Certificates#certificate-authorities).
- Access lists (with their country rules and the comments of their rules), DNS credentials (with their domains), Dynamic DNS records and users
- Settings: runtime settings, Landing pages (the default site, the page choices and custom pages), OIDC sign-in, Notifications (the mail server, the public URL and the mail language; see [Notifications](Notifications)), monitoring and GeoIP, backup schedules and the CrowdSec settings
- Webhooks: the webhooks of Settings, Notifications (name, events, URL and signing secrets; see [Notifications](Notifications#webhooks)). Their deliveries are never part of a backup
- Custom files: everything in `custom_nginx/`, and the CrowdSec pages `ban.html` and `captcha.html` of older versions

Dynamic DNS records are a backup type of their own (Dynamic DNS). Their history is not backed up. A restored record is checked again by the next cycle: an enabled one starts as Pending, a disabled one stays disabled. A record whose DNS credential is not in the restore, or is of another provider or owner than the record, is dropped, and the result says so. The updater is paused while a restore or merge runs. The URL of a Custom HTTP record and the account details of the Namecheap, No-IP and Dynu presets (user name, domain, password) travel only in a backup with secrets. A restored record that lacks them is disabled and asks for them again ("Enter the URL again" or "Enter the password again"). A page export (Import and export on the list pages) made by a user who is not an administrator holds no custom URL and only the preset account details of that user's own records; those records restore disabled and ask for the password or URL again. See [DNS](DNS).

A DNS record that NPMpro manages for a host (see [DNS records for a host](DNS-Host-records#dns-records-for-a-host)) travels with the Dynamic DNS records and follows its host. A restore never creates or deletes a record at a provider. A managed record whose host is not restored is dropped, and the result says so; so is a managed record left over from a failed delete at the provider. When a hosts-only restore removes the host or one of its names, the record is kept as a plain Dynamic DNS record without a host; one that was paused by its disabled host stays disabled until you enable it. A merge skips a managed record whose host item is not added or replaced, or that does not have the name, and shows the reason. A restored record that NPMpro created is create-only again until its first write: when the name then holds another value, for example after the IP changed, it shows as a record that already exists, and you choose **Adopt and update** or **Leave alone**.

A backup from an older version that holds `crowdsec/crowdsec.conf` restores into the CrowdSec settings: a hand-edited file is imported first. The generated bouncer file `/data/npmpro/crowdsec.conf` is not in backups; it is written again from the settings. A merge does not import a `crowdsec/crowdsec.conf` from an older backup: use **Replace** (restore) for old backups.

The page files under `/data/public/pages/` are written again from the database after a restore. A hand-edited `ban.html` or `captcha.html` in an older backup becomes the custom ban or captcha page on a full restore of the CrowdSec files; a merge restore does not import it (nor the page settings of an older backup's `crowdsec.conf`). See [Landing pages](Landing-pages).

A backup never holds traffic statistics (they are not backed up at all), logs, the audit log, sessions, the GeoIP database files (NPMpro downloads them again), the database file `npmpro/database.sqlite` itself, the key files `npmpro/keys-ec.json` and `npmpro/secret.key` (and the retired keys in `npmpro/retired-keys`), the cookie secret `npmpro/cookie-secret`, or other backups (`/data/backups`). Host configs and access list password files are not in it either: NPMpro writes them again after a restore.

## Creating a backup

1. Tick the parts you want (all are ticked at first).
2. Keep **Include secrets** on for a complete backup and enter a passphrase twice (at least 12 characters). Private keys, password hashes, two-factor secrets, DNS credential values, the OIDC client secret, the GeoIP license key, the CrowdSec API key and captcha secret, the mail password are then included, and the whole file is encrypted with the passphrase. NPMpro does not store the passphrase: write it down, without it the backup cannot be restored. An API token cannot make a backup with secrets (nor export items with secrets) or set a schedule passphrase: use a signed-in session; a token may still make backups without secrets and schedules without a passphrase.
3. Click **Download** to save the file on your computer, or **Keep on server** to store it in `/data/backups`.

With **Include secrets** off the file is not encrypted and leaves the secrets out. It still contains host names, users and settings, and personal data: user email addresses and names, the ACME and alert addresses, the sender addresses, the SMTP username, the OIDC client id and the GeoIP account id. Keep it private like a password file. After restoring it, enter the passwords, keys and credentials again (the restore lists the parts that came without them). The CrowdSec settings come back without the API key: with an AppSec URL, AppSec would refuse every request without it, so NPMpro keeps the bouncer off (nothing is blocked, and nothing is checked) and Settings, CrowdSec shows a warning. Enter the CrowdSec API key in Settings, CrowdSec and save, and the bouncer is on again (see [TLS client authentication and AppSec](CrowdSec-Settings#tls-client-authentication-and-appsec)).

## Stored backups

The list shows the backups in `/data/backups` with their contents. Use the menu of a row to download, restore or delete a backup, and **Upload backup** to add a file from your computer (up to 2 GiB).

Backups marked **Automatic** are made by NPMpro before every restore, merge, page import and [database move](Database) and are kept in `/data/backups/auto` (the newest 5, and apart from them the newest 5 made before page imports). They are encrypted with this instance's key, need no passphrase and can only be restored on this instance, also after the key was rotated, see [Instance key backups and a rotation](#instance-key-backups-and-a-rotation).

`/data/backups/database` holds the copies of the SQLite database that NPMpro makes before it updates the database. They are not shown in the list; see [Troubleshooting](Troubleshooting#database-backup-and-restore).

## Instance key backups and a rotation

Automatic backups and scheduled backups with the **Instance key** protection are sealed with this instance's key (see [The instance key](Instance-key#the-instance-key)). A new file names its key in the header by an id (a short hash, never the key). When the key is rotated with `secret-key.js rotate`:

- **A key file:** the old key is kept in `/data/npmpro/retired-keys/`. NPMpro opens a backup with the current key or with the retired key its header names, so the files made before the rotation still restore. A file without an id (made by an earlier version) is tried with the current key and then with each retired key, newest first. The list shows **Made with an earlier key** on a file made with a retired key. NPMpro removes a retired key when no stored instance backup and no `secret-key-*.json` backup in `/data/backups/database` needs it any more (it checks when it removes old automatic backups, and at start). Deleting the `secret-key-<stamp>.json` of a rotation frees its key. Keep `retired-keys` with your copies of the data folder.
- **`SECRET_KEY`:** no old key is kept in `/data`, so the files made with the old key no longer restore on this instance. Before it rotates, `secret-key.js rotate` lists them and asks for `--yes`. The list shows **Made with a key this instance does not have** on them (an old file without a key id, made before ids existed, is still listed as current but no longer restores; `rotate` lists it too), and a restore says "This automatic backup was made with a key this instance no longer has. It can be restored only with that key." They can be restored again by an instance that has that key.
- Passphrase backups and backups without secrets do not depend on the instance key and are not affected.

## Scheduled backups

The **Scheduled backups** card makes backups on its own and stores them in `/data/backups` with the other stored backups. They protect you against bad changes, not against losing the disk: copy the files to another machine if you need that.

Click **Add schedule** and fill in:

- **Name:** shown on the card and as a badge on the schedule's files.
- **When:** **Every N hours** (1 to 24), **Daily** at a time, **Weekly** on a weekday at a time, or **Monthly** on a day from 1 to 28 at a time. Times use the time zone of the container (`TZ`, or Time zone in Settings, Advanced); the card names it ("Times in Europe/Berlin") and shows the next run. On the day clocks go forward, a time that does not exist runs at the first minute after it; on the day they go back, a time that occurs twice runs once.
- **What to include:** the same parts as a manual backup.
- **Protection:**
  - **Passphrase:** secrets are included and the file is encrypted with the passphrase. The passphrase is stored encrypted on this instance, so the schedule can use it; the files restore anywhere with it. When you edit the schedule, leave the field empty to keep the stored passphrase.
  - **Instance key:** secrets are included and the file is encrypted with this instance's key. There is nothing to remember, but the file only restores on this instance; another instance refuses it with "This backup was made with another instance's key".
  - **Without secrets:** not encrypted, private keys, passwords and credentials are left out, as with a manual backup without secrets.
- **Keep** (1 to 100): after each successful run, older files of this schedule are deleted until this many remain. Only the schedule's own files count: manual, uploaded, automatic and other schedules' files are never deleted.

You can add several schedules, for example a daily one that keeps 7 files and a monthly one with a passphrase that keeps 12.

The card lists each schedule with its timing, protection, the number of files it keeps and its last run. The menu of a row has:

- **Run now:** makes a backup at once; the next planned run stays as it is.
- **Edit:** changes the schedule.
- **Pause** and **Resume:** a paused schedule keeps its settings and files and makes no backups.
- **Delete:** the schedule's files stay as plain stored backups, unless you tick **Also delete its stored backups**.

In **Stored backups**, scheduled files show the schedule's name as a badge, and a **Schedule** filter shows the files of one schedule, or with **Not scheduled** all the others.

When runs happen:

- NPMpro checks the schedules every minute, starting 5 minutes after the container starts.
- A run that was due while NPMpro was stopped runs once after the start, not once for every missed time.
- While another backup or restore runs, a due run waits. After 60 minutes it gives up and the schedule shows "Skipped: another backup or restore was running".
- A failed run leaves no file behind.

When a run fails:

- The schedule shows **Failed** with the error.
- The dashboard shows "Scheduled backup failed: <name>" with a link to the backup settings. It goes away after the next successful run, or when you pause or delete the schedule.
- The Audit Logs list every run as **Backup succeeded** or **Backup failed**.

The schedules themselves are part of Settings in a backup (**Backup schedules**). A backup without secrets leaves their passphrases out, so passphrase schedules come back paused until you enter the passphrase again. After a restore the restoring administrator owns the schedules and their next runs are worked out again. A Replace restore of the schedules turns every scheduled file on the instance into a plain stored backup, so a restored schedule never deletes files it did not make.

## Restoring

The restore window has two modes at the top: **Replace** swaps whole parts of this instance for the ones in the backup, **Merge** adds the backup's items without deleting anything (see [Merging](#merging)). A file exported from a list page holds only some items and can only be merged.

### Replace

1. Choose **Restore** in the menu of a stored backup and enter its passphrase if it has one.
2. The window shows what the backup holds. Untick the parts you want to keep as they are on this instance.
3. Check the lists below the selection:
   - references that will be cleared: for example a proxy host whose certificate is neither in the restore nor on this instance loses its certificate and is served without TLS until you choose another one
   - users that are skipped: your own account is never replaced
4. Tick the confirmation and click **Restore**.

What happens:

- The chosen parts on this instance are replaced by the ones in the backup, with the same ids. Parts you did not choose stay as they are.
- You stay signed in with your own account, password and two-factor setup. All other restored users are signed out and sign in again with their password and two-factor setup from the backup. Restored users keep their OIDC links, except a user linked to your own OIDC identity, whose link is cleared.
- NPMpro makes an automatic backup first. If the restore fails (for example because nginx rejects a restored custom nginx file), everything is rolled back and the error shows the nginx message.
- Hosts that nginx rejects on their own are taken offline and listed in the result; fix them on their host page.
- When restored settings only apply at start-up, the result asks you to restart the container.

A backup made by a newer NPMpro version cannot be restored: update NPMpro first.

## Merging

Choose **Merge** in the restore window to add the items of a backup to this instance. Nothing is deleted, and every merge shows a dry run before anything changes.

1. Untick the parts you do not want. **Choose items** below a part picks single items from it; the part then shows for example "3 of 12".
2. Check **Changes**: the counts of what is added, replaced, skipped or matched, then **Needs a choice** with every item that meets one on this instance. **Show all changes** lists every item.
3. Make the choices (the first one is the default):
   - a proxy, redirection or 404 host whose domain is already used by a host here, or a stream with the same port and protocol: **Skip** or **Replace the existing one** (the existing host is overwritten and keeps its id). A host that meets several hosts, or a host of another type, can only be skipped.
   - a certificate with the same domains: **Use the existing one** or **Add as new**
   - an access list or DNS credential with the same name: **Use the existing one** or **Add as new** (a DNS credential gets " (2)" after its name)
   - a user with the same email: **Use the existing one** or **Replace the existing one**. Your own account is never replaced. A merged user's OIDC link is cleared; the user links again at the next OIDC sign-in.
   - a settings group or custom file that differs from this instance: **Keep this instance's** or **Take the backup's**
4. Check the linked items and the lists below them, then tick the confirmation and click **Restore** (in a page import the button is **Import**, see below).

Linked items: the certificate, mTLS CA, access list and DNS credential that a chosen host or certificate uses come along and show which items need them. Untick one to leave it out: the host then uses the matching item on this instance, or loses the link if there is none. Every link that is cleared is listed before you confirm, and so are the imported items that need their passwords, keys or credentials filled in (a backup without secrets).

Imported items belong to the user with the same email on this instance, otherwise to you.

The merge applies exactly the dry run you confirmed. If something changed on the instance in the meantime (for example someone added a host with one of the backup's domains), the merge stops without changing anything and shows the new dry run to check again. As with Replace, NPMpro makes an automatic backup first and rolls everything back if nginx rejects the result.

## Import and export on the list pages

The Proxy hosts, Redirection hosts, 404 hosts, Streams, Certificates, Access lists and DNS credentials pages have **Export** and **Import** next to the Add button. They move single items between instances and are also open to users who are not administrators. DNS credentials use the Certificates permission: view to export, manage to import.

**Export** (needs view permission on the page):

1. Tick the items to export (all are ticked at first; **Select all** and **None** help with long lists).
2. Their linked certificates, access lists and DNS credentials are ticked under **Needed by the chosen items**; untick the ones you do not want. Linked items of a kind you cannot view are left out.
3. **Include secrets** with a passphrase entered twice adds private keys, access list passwords and DNS credential values, encrypted. It needs manage permission on the page and on the linked items you include. ACME account keys only go into an export with secrets made by an administrator.
4. Click **Download**. The file goes to your browser and is not stored on the server.

**Import** (needs manage permission on the page):

1. Click **Import** and choose a `.npmpro` file (up to 200 MB), then enter its passphrase if it has one.
2. The merge window opens for the page's kind and its linked items. There is no Replace, and users, settings and custom files are never imported from a page.
3. Make the choices as in [Merging](#merging), tick the confirmation and click **Import**.

Added items always belong to you, and a replaced host keeps its owner. If you are not an administrator, an import is refused when an item holds settings only administrators may set: advanced nginx config, serving files outside `/var/www`, a unix socket (`unix:`) or a request variable (`$`) as the forward target, or a domain name that is a regular expression (starting with `~`). Every import and every merge under Settings, also by an administrator, is refused when an item holds a value the API would refuse, for example a port that is not a number, a domain containing `;`, or a stream on a port NPMpro listens on itself or with a range wider than 1000 ports (a disabled stream may use such a port, it listens nowhere). The renewal settings of imported Let's Encrypt certificates are rebuilt for this instance: its own paths and ACME account, without hooks. Linked items of a kind you cannot manage are not imported: they are matched with an existing item or their link is cleared (for example hosts imported without their certificate are served without TLS until you choose one). **Replace** is offered only for hosts you may edit, and a host you cannot see still blocks its domain, so the clashing item can only be skipped.

## Good to know

- With **Include secrets** the whole file is encrypted with the passphrase (at least 12 characters, AES-256-GCM, key from scrypt). A wrong passphrase or a changed file is refused with "Wrong passphrase or damaged backup file".
- **Keep on server** stores files in `/data/backups` (folder mode 700, files 600). Scheduled files carry `-s<id>` in their name.
- In **Replace**, a reference to something that does not exist after the restore (a certificate, an access list, an mTLS CA or a DNS credential that was neither restored nor on the instance) is cleared, never matched by name or domain. The owner of a removed user's items becomes the restoring administrator. The window lists every reference it will clear before you confirm.
- A merge that finds the instance changed since the dry run stops with "Something changed on this instance since the preview", applies nothing and shows the new dry run.
- In **Merge** every part has **Choose items** to pick single hosts, certificates, lists, credentials or users. **Replace** and **Create backup** always work on whole parts.
- DNS credentials include their domains. A restore drops a domain whose credential is not in the backup; when a credential is handed to the administrator and the administrator already keeps one of its domains, that domain is dropped with a note. A merge skips a domain the target owner already keeps and reports the domains it skipped. A backup made before domains existed holds none: restoring it in **Replace** mode removes the domains of this instance.
- The Notifications part holds the mail password only in a backup with secrets. Without secrets, a merge keeps the password this instance already has, and a restore leaves it empty, so enter it again in Settings, Notifications.
- The Webhooks part holds each webhook's URL and signing secrets only in a backup with secrets. A webhook restored from a backup without secrets, or whose stored values this instance could not open when the backup was made (a line in the log names it), comes back turned off with the reason **Restored without its URL**; open it, enter the URL again and save: a new secret is shown once and the webhook is on again. A webhook that comes back with its URL and secret sends as before, with a fresh failing period. No `webhook.disabled` event or mail is sent for a restored webhook. **Replace** removes the delivery log of the replaced webhooks; a merge adds the webhooks of the backup and skips one whose name an instance webhook has already.
- Restoring or merging the Notifications and Webhooks parts, like the users, OIDC sign-in, runtime settings, CrowdSec and Monitoring (GeoIP) settings parts, needs a signed-in session: an API token is refused.
- One backup or restore runs at a time, and certificate renewal pauses during a restore.
- A restore or merge also rolls back completely when `nginx -t` fails, for example because of a broken file in `custom_nginx`.
- Before database migrations NPMpro copies a SQLite database to `/data/backups/database` (see [Upgrade notes](Upgrade-notes#database-copy-before-upgrades)).
