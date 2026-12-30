# Migrating from Nginx Proxy Manager

**Migrating back to the original nginx-proxy-manager is not possible.** Make a backup before migrating, so you can revert if needed.

There are two ways. The wizard brings everything into a new NPMpro and only reads the old installation, so the old one stays as it was. Use [the old folders](#with-the-old-folders) when the old installation has a MySQL, MariaDB or PostgreSQL database.

## With the wizard

1. Read [Compatibility](Compatibility) first.
2. Install NPMpro with a new, empty data folder (see [Installation](Installation)). While the old container still runs, give NPMpro other ports.
3. Open the web UI, create the administrator and turn on **Take over an existing nginx-proxy-manager or NPMplus**. Later the same window is in Settings, Backup and restore, as long as NPMpro has no hosts, certificates, access lists, DNS credentials or other users.
4. Run the command the wizard shows on the machine with the old container. It stops the container and packs its files:

   ```sh
   docker stop npm
   (umask 077; docker run --rm --volumes-from npm:ro alpine tar -C / -cz --exclude=data/logs data etc/letsencrypt > npm-export.tar.gz)
   ```

5. Upload the file (up to 500 MB). Instead of an upload you can mount the old folders read-only at `/import/data` and `/import/letsencrypt`; the wizard then offers the folder. The certbot folder is read from `/import/letsencrypt` when it is mounted, from `etc/letsencrypt` inside an archive (where the command puts it), or from a `letsencrypt` folder beside the data folder.
6. Check the preview: what comes over, what changes and what needs your attention. Two switches leave out the old users or the custom nginx files.
7. Choose the database: SQLite is recommended. For MySQL, MariaDB or PostgreSQL enter an empty database and test the connection. The data is taken over first and moved to the server afterwards, with one restart (see [Database](Database)).
8. Take over. NPMpro makes a backup, tests the configuration with nginx and puts everything back when the test fails.
9. Check your hosts, give NPMpro the ports of the old container, and delete the export file: it holds private keys and passwords.

Not taken over: logs, statistics, the audit log, sessions, environment values, pictures of users and all settings but the default site. The old users sign in with their old passwords. An old account with the email address of the new administrator becomes part of the new account, whose password stays. Certificates keep working; the preview names those that will not renew by themselves.

The card for the takeover shows only while NPMpro is new: as soon as it has a host, a stream, a certificate, an access list, a DNS credential or another user, the card is gone.

The preview leaves out custom nginx files nested more than 15 folders deep.

If the takeover is interrupted (power loss, container killed), restore the automatic backup made before it.

A `database.sqlite` left in the data folder of an installation that uses MySQL, MariaDB or PostgreSQL cannot be told from a live one, so such an installation cannot use the wizard.

## With the old folders

Data of nginx-proxy-manager 2.17.0 and newer is taken over like older versions.

1. Read [Compatibility](Compatibility) first: some DNS plugins were replaced (certificates using them must be recreated), route53 is not supported, and the web UI uses https.
2. Make a backup of your data and letsencrypt folders (a copy with `cp -a` is enough). With a MySQL or PostgreSQL database, dump it first.
3. Download the latest [compose.yaml](https://raw.githubusercontent.com/TheBlackBush/NPMpro/refs/heads/main/compose.yaml) of NPMpro.
4. Set the paths of `/data` and `/etc/letsencrypt` to the ones you used with nginx-proxy-manager (uncomment the letsencrypt volume line for this). If those folders belong to a non-root user, set `PUID` and `PGID` to it and uncomment `FOWNER` and `DAC_OVERRIDE` in `cap_add`; without them the container takes the folders over, or stops with a message naming this fix ("/data/.env could not be created: /data belongs to user ...", "/data can not be read: it belongs to user ..." or, while `/etc/letsencrypt` is copied, "The files belong to another user: set PUID and PGID to that user and add the FOWNER and DAC_OVERRIDE capabilities ...").
5. Optional: set `TZ`. Most other options can be set later in the web UI.
6. Stop nginx-proxy-manager.
7. Deploy the NPMpro compose.yaml with the `/etc/letsencrypt` mount. NPMpro copies your certificates into its data folder and then waits. `docker logs npmpro` says "All certbot certs have been copied, please remove the /etc/letsencrypt mountpoint and redeploy". The web UI is not up yet.
8. Remove the `/etc/letsencrypt` line from `compose.yaml` and run `docker compose up -d`. NPMpro now starts with the copied certificates (your old folder stays untouched; delete it when everything works). The `/data` folder does change: NPMpro copies the database and key files into `/data/npmpro`, removes the old ones, and keeps a database backup in `/data/backups/database`; the backup from step 2 is your way back. The first start may log `nginx: [emerg] open() ... assets.conf failed` and "The previous host configs do not pass nginx -t": NPMpro then writes new host configs, which is expected.
9. Check every host: websockets are always on (the button is gone), and only administrators can set custom nginx config. The per-host switches Cache Assets and Block Common Exploits do not exist in NPMpro: a host that had one of them on loses that setting. NPMpro has no filter for common exploits of its own. To block requests that match known attacks, set up [CrowdSec](CrowdSec) with AppSec: in Settings, CrowdSec turn on **Enable the bouncer** and enter the **AppSec URL**. More in [Host options](Host-options).
10. If you proxy NPMpro (or NPM) through another NPMpro (or NPM) instance, change the scheme from http to https.
11. Check: sign in, open a host, request one certificate.
12. Report migration issues: https://github.com/TheBlackBush/NPMpro/issues

## ACME account

A migrated certificate names the ACME account of its old certbot folder. If NPMpro does not know that account, the renewal check that runs at the first start registers a new account with the CA before it renews (with `ACME_EMAIL` as the address when set). This is expected and needs no action.

## Users and their Allowed Proxy Hosts

The list of proxy hosts a user with the Item Visibility "Created Items Only" may use as well (Allowed Proxy Hosts) is carried over and works from the first start. Check it under Users, **Permissions**: see [Allowed Proxy Hosts](Usage-Settings-and-users#allowed-proxy-hosts).

## Next

Set up [CrowdSec](CrowdSec) to block attackers.
