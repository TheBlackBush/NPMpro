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
- Webhooks: the webhooks of Settings, Notifications (name, events, URL and signing secrets; see [Notifications](Notifications-Webhooks#webhooks)). Their deliveries are never part of a backup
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

`/data/backups/database` holds the copies of the SQLite database that NPMpro makes before it updates the database. They are not shown in the list; see [Database](Database#database-backup-and-restore).

## Instance key backups and a rotation

Automatic backups and scheduled backups with the **Instance key** protection are sealed with this instance's key (see [The instance key](Instance-key#the-instance-key)). A new file names its key in the header by an id (a short hash, never the key). When the key is rotated with `secret-key.js rotate`:

- **A key file:** the old key is kept in `/data/npmpro/retired-keys/`. NPMpro opens a backup with the current key or with the retired key its header names, so the files made before the rotation still restore. A file without an id (made by an earlier version) is tried with the current key and then with each retired key, newest first. The list shows **Made with an earlier key** on a file made with a retired key. NPMpro removes a retired key when no stored instance backup and no `secret-key-*.json` backup in `/data/backups/database` needs it any more (it checks when it removes old automatic backups, and at start). Deleting the `secret-key-<stamp>.json` of a rotation frees its key. Keep `retired-keys` with your copies of the data folder.
- **`SECRET_KEY`:** no old key is kept in `/data`, so the files made with the old key no longer restore on this instance. Before it rotates, `secret-key.js rotate` lists them and asks for `--yes`. The list shows **Made with a key this instance does not have** on them (an old file without a key id, made before ids existed, is still listed as current but no longer restores; `rotate` lists it too), and a restore says "This automatic backup was made with a key this instance no longer has. It can be restored only with that key." They can be restored again by an instance that has that key.
- Passphrase backups and backups without secrets do not depend on the instance key and are not affected.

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
