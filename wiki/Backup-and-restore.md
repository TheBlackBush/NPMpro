# Backup and restore

NPMpro saves your hosts, certificates, users and settings to one `.npmpro` file and restores it on the same or another instance (SQLite, MySQL/MariaDB or Postgres). You do not need to copy the whole `/data` folder. The page is under Settings, Backup and restore; only administrators see it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/backup-dark.png">
  <img alt="Settings, Backup and restore" src="images/backup-light.png" width="720">
</picture>

| I want to... | Page |
| --- | --- |
| Know what a backup holds and leaves out | [What a backup holds](#what-a-backup-holds) |
| Make a backup now | [Creating a backup](#creating-a-backup) |
| Make backups on a timetable | [Backup: Scheduled backups](Backup-Scheduled-backups) |
| Restore a backup, merge it into this instance, or move single items | [Backup: Restore and merge](Backup-Restore-and-merge) |
| Open an old backup after an instance key rotation | [Instance key backups and a rotation](#instance-key-backups-and-a-rotation) |

## What a backup holds

- Hosts: proxy hosts (with their custom locations and access list links), redirection hosts, 404 hosts and streams.
- Certificates: Let's Encrypt, custom and mTLS CA certificates with their files, and the ACME accounts (their keys only in a backup with secrets). EAB keys are never in a backup. An account restored from a backup without secrets registers again at the next certificate request; a CA that needs EAB then asks for its keys in the Connect window of Settings, Certificates & TLS, ACME account. A certificate keeps its CA in a backup; restored onto an instance without that CA's account, it registers one at its next request or renewal, or reports the missing EAB keys. What a restore does with a removed CA: [Usage: Certificates](Usage-Certificates#certificate-authorities).
- Access lists (with their country rules and rule comments), DNS credentials (with their domains), Dynamic DNS records and users.
- Settings: runtime settings, [Landing pages](Landing-pages), OIDC sign-in, [Notifications](Notifications) (mail server, public URL, mail language), monitoring and GeoIP, backup schedules and the CrowdSec settings.
- Webhooks: name, events, URL and signing secrets ([Webhooks](Notifications-Webhooks#webhooks)). Their deliveries are never in a backup.
- Custom files: everything in `custom_nginx/`.

A backup does not hold traffic statistics, logs, the audit log, sessions, the GeoIP files (NPMpro downloads them again), other backups, or the [instance key](Instance-key) and the cookie secret. Keep the key apart from the backup, or an encrypted instance backup cannot be opened. Host configs and access list password files are written again after a restore.

Dynamic DNS records are a backup type of their own, see [DNS](DNS):

- Their history is not backed up. The next check runs again for each restored record: an enabled one starts as Pending, a disabled one stays disabled.
- A record whose DNS credential is not in the restore, or belongs to another provider or owner, is dropped and the result says so.
- The URL of a Custom HTTP record and the account details of the Namecheap, No-IP and Dynu presets travel only in a backup with secrets. Without them the record is disabled and asks again ("Enter the URL again", "Enter the password again").
- A page export made by a user who is not an administrator holds no custom URL and only the preset account details of that user's own records, so those restore disabled and ask again.

A DNS record that NPMpro manages for a host ([DNS: Host records](DNS-Host-records#dns-records-for-a-host)) travels with the Dynamic DNS records and follows its host:

- A restore never creates or deletes a record at a provider.
- A managed record whose host is not restored is dropped, and so is one left over from a failed delete at the provider.
- When a hosts-only restore removes the host or one of its names, the record stays as a plain Dynamic DNS record; one paused by its disabled host stays disabled until you enable it.
- A merge skips a managed record whose host item is not added or replaced, and shows the reason.
- A restored record that NPMpro created is create-only again until its first write. When the name then holds another value, choose **Adopt and update** or **Leave alone**.

A backup from an older version that holds `crowdsec/crowdsec.conf` restores into the CrowdSec settings with **Replace**; a merge does not import it. A hand-edited `ban.html` or `captcha.html` in such a backup becomes the custom ban or captcha page on **Replace**, and a merge does not import it either. The generated bouncer file `/data/npmpro/crowdsec.conf` is not in a backup; it is written again from the settings.

## Creating a backup

1. Tick the parts you want (all are ticked at first).
2. Keep **Include secrets** on for a complete backup. Private keys, password hashes, two-factor secrets, DNS credential values, the OIDC client secret, the GeoIP license key, the CrowdSec API key and captcha secret, and the mail password are then included.
3. Enter a passphrase twice (at least 12 characters). It encrypts the whole file (AES-256-GCM, the key derived with scrypt). NPMpro does not store it: write it down, because without it the backup cannot be restored.
4. Click **Download** to save the file on your computer, or **Keep on server** to store it in `/data/backups`.

An API token cannot make a backup with secrets: use a signed-in session ([API tokens](API-tokens-and-MCP)).

With **Include secrets** off the file is not encrypted and leaves the secrets out. It still holds host names, users, settings and personal data (user email addresses, usernames and names, the ACME, alert and sender addresses, the SMTP username, the OIDC client id and the GeoIP account id). Keep it private like a password file. After a restore, enter the passwords, keys and credentials again; the restore lists the parts that came without them. An access list user whose password did not come along cannot sign in until you set one; the hosts that use the list still ask for a password and do not open. The result window names such lists; set a password for those users so they can sign in again. A merge does the same for the lists it adds. The CrowdSec settings come back without the API key, so the bouncer stays off until you enter it: [TLS client authentication and AppSec](CrowdSec-Settings#tls-client-authentication-and-appsec).

## Stored backups

The list shows the backups in `/data/backups` (folder mode 700, files 600) with their contents. The menu of a row downloads, restores or deletes a backup. **Upload backup** adds a file from your computer (up to 2 GiB).

Backups marked **Automatic** are made before every restore, merge, page import and [database move](Database). They are kept in `/data/backups/auto` (the newest 5, and apart from them the newest 5 made before page imports). They are encrypted with this instance's key and need no passphrase, but restore only on this instance (also after a key rotation, see below).

`/data/backups/database` holds copies of the SQLite database made before an update. They are not in the list: [Database](Database#database-backup-and-restore).

## Instance key backups and a rotation

Automatic backups and scheduled backups with the **Instance key** protection are sealed with this instance's key ([Instance key](Instance-key#the-instance-key)). After `secret-key.js rotate`:

- **Key file:** the old key stays in `/data/npmpro/retired-keys/`, so older files still restore. The list marks them **Made with an earlier key**. NPMpro removes a retired key when no stored backup needs it. Keep `retired-keys` with your copies of the data folder.
- **`SECRET_KEY`:** no old key is kept, so older files no longer restore here. `rotate` lists them and asks for `--yes`. The list marks them **Made with a key this instance does not have**. An instance that has the old key can still restore them.
- Passphrase backups and backups without secrets do not depend on the key.

## Good to know

- A wrong passphrase or a changed file is refused with "Wrong passphrase or damaged backup file".
- In **Replace**, a reference to something that does not exist after the restore (a certificate, an access list, an mTLS CA or a DNS credential) is cleared, never matched by name. The window lists every reference it will clear.
- DNS credentials include their domains. A restore drops a domain whose credential is not in the backup. A backup made before domains existed holds none, so **Replace** removes the domains of this instance.
- The mail password is in a backup only with secrets. Without them a merge keeps the password this instance has, and a restore leaves it empty: enter it in Settings, Notifications.
- A webhook restored without its URL and secrets (a backup without secrets, or values this instance could not open when the backup was made) comes back off with the reason **Restored without its URL**. Enter the URL, save, and a new secret is shown once. No `webhook.disabled` event or mail is sent for it. A webhook restored with its URL and secret starts a fresh failing period. **Replace** removes the delivery log of the replaced webhooks; a merge skips a webhook whose name already exists.
- Restoring or merging the users, OIDC, runtime settings, CrowdSec, Monitoring (GeoIP), Notifications and Webhooks parts needs a signed-in session: an API token is refused.

To bring in an installation of nginx-proxy-manager or its fork, use [the wizard](Migrating-from-Nginx-Proxy-Manager#with-the-wizard). Its card is at the end of Settings, Backup and restore while NPMpro is new.
