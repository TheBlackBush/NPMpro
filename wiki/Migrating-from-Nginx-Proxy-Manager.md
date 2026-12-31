# Migrating from Nginx Proxy Manager

**Migrating back to the original nginx-proxy-manager is not possible.** Make a backup before migrating, so you can revert if needed.

There are two ways. The wizard brings the hosts, certificates, access lists, DNS credentials and users into a new NPMpro and only reads the old installation. You can go back by stopping NPMpro and starting the old container. Use [the old folders](#with-the-old-folders) when the old installation has a MySQL, MariaDB or PostgreSQL database.

## With the wizard

Do not use the wizard when the old installation uses MySQL, MariaDB or PostgreSQL. If its data folder still holds an old `database.sqlite`, the wizard takes over that old file without a warning.

1. Read [Compatibility](Compatibility) first.
2. Install NPMpro with a new, empty data folder (see [Installation](Installation)). While the old container runs, set `HTTP_PORT=8080`, `HTTPS_PORT=8443` and `NPM_PORT=82` in `compose.yaml`, or other free ports.
3. Open the web UI, at `https://<server-ip>:82` with the ports of step 2. On the setup page fill in the administrator, turn on **Take over an existing nginx-proxy-manager or NPMplus** and select **Create account and continue**: the takeover follows as the second step on the same page. Without the switch, or after **Skip**, use **Take over…** in Settings, Backup and restore, while NPMpro is still empty.
4. Choose your project under **Old installation** and run the command the wizard shows on the machine with the old container. It stops the container, so your sites are offline until step 9, and packs its files:

   ```sh
   docker stop npm
   (umask 077; docker run --rm --volumes-from npm:ro alpine tar -C / -cz --exclude=data/logs data etc/letsencrypt > npm-export.tar.gz)
   ```

   If your container has another name (see `docker ps -a`), replace `npm` in both places. Copy the file to the computer with your browser.
5. Upload the file (up to 500 MB). You can also [mount the old folders](#mount-the-old-folders-instead-of-an-upload) instead.
6. Check the preview: what comes over, what changes and what needs your attention. Two switches leave out the old users or the custom nginx files.
7. Choose the database: SQLite is recommended. For MySQL, MariaDB or PostgreSQL enter an empty database and test the connection. The data is taken over first and moved to the server afterwards, with one restart (see [Database](Database)).
8. Select **Take over now**. NPMpro makes a backup first and tests the configuration with nginx. If nginx refuses the custom nginx files, everything is put back and you can choose **Take over without them**. A single host that nginx rejects stays offline, and the result names it. When everything is finished, also the move to a database server, the result offers usernames for the users without one, taken from their email addresses: choose who gets one and save, and they can also sign in with it.
9. Remove the port variables of step 2, run `docker compose up -d` and check your hosts. The web UI is on port 81 again. Keep the old container stopped, also after a reboot: `docker update --restart=no npm`. Delete the export file: it holds private keys and passwords.

The takeover is offered only while NPMpro has no hosts, streams, certificates, access lists, DNS credentials or other users. After that the card in Settings is gone.

Not taken over: logs, statistics, the audit log, sessions, environment values, pictures of users and all settings but the default site.

With **Users** on, the old users sign in with their old passwords. An old account with the email address of the new administrator becomes part of the new account: the new password stays and the old two-factor sign-in is dropped.

The preview names certificates whose files are missing and those that will not renew by themselves. It also names custom nginx files that are left out: names and folders may have letters, digits, `.`, `_` and `-` only, and a file may be at most 13 folders below `custom_nginx` (fewer in an archive with folders above `data`).

If the takeover is interrupted (power loss, container killed), open Settings, Backup and restore. Restore the newest **Automatic** backup under Stored backups, with **Replace** and all parts. Then start the takeover again.

### Mount the old folders instead of an upload

1. Stop the old container.
2. Add `/path/to/old/data:/import/data:ro` to the volumes in `compose.yaml`. For nginx-proxy-manager also add `/path/to/old/letsencrypt:/import/letsencrypt:ro`.
3. Run `docker compose up -d`, open the wizard and choose **Use the mounted folder**.
4. Remove the lines when the takeover is done.

If the wizard says that files cannot be read, they belong to another user: upload an archive instead.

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
