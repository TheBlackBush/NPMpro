# Migrating from Nginx Proxy Manager

**Migrating back to the original nginx-proxy-manager is not possible.** Make a backup before migrating, so you can revert if needed.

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
