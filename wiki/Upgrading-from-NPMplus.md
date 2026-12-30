# Upgrading from NPMplus

NPMpro can take over an existing NPMplus data volume. Paths like `/data/...` are paths inside the container; on the host, `/data` is the folder you mounted to it (for example `/opt/npmplus`).

There are two ways. This page describes the upgrade in place. To keep the old installation as it is, start a new NPMpro and [take it over with the wizard](Migrating-from-Nginx-Proxy-Manager#with-the-wizard): it works the same for NPMplus, with this command:

```sh
docker stop npmplus
(umask 077; docker run --rm --volumes-from npmplus:ro alpine tar -C / -cz --exclude=data/nginx/logs --exclude='data/nginx/*.log*' --exclude=data/goaccess data > npmplus-export.tar.gz)
```

Replace `npmplus` in both places when your container has another name.

An installation with an external database can only be upgraded in place.

## Before you start

- Make a backup of the data folder (`cp -a` of the stopped container's folder is enough).
- With an external database (MySQL/MariaDB via `DB_MYSQL_*`, Postgres via `DB_POSTGRES_*`), dump the database. It is renamed in place and is not part of the data folder backup. For this upgrade an external database needs MySQL 8.0, MariaDB 10.5.2 or any supported PostgreSQL version. A move in Settings, Database needs MariaDB 10.6 (see [Database](Database#requirements-for-a-move)).
- With a non-root `PUID`, set `PUID` and `PGID` to the owner of the data folder and uncomment `FOWNER` and `DAC_OVERRIDE` in `cap_add`. Otherwise the container takes the folder over (`chown root`) and, when it cannot, stops with a message naming this fix, see [Troubleshooting](Troubleshooting#permission-and-capability-messages). The messages: **"/data/.env could not be created: /data belongs to user ... and the container could not take it over"** and **"/data can not be read: it belongs to user ... and the container could not take it over."**
- Take the [compose.yaml](https://github.com/TheBlackBush/NPMpro/blob/main/compose.yaml) of NPMpro and keep your volume path and variables. A variable NPMpro does not support stops the container with a message, see [Variables that were removed](Upgrade-notes#variables-that-were-removed).

## What happens on the first start

- NPMpro copies `/data/npmplus` to `/data/npmpro`, checks the copy (a content comparison, and an integrity check for SQLite) and renames the old folder to `/data/npmplus.backup-<date>`, with a `MOVED-TO-NPMPRO.txt` note inside.
- If a check fails, the container waits and `/data/npmplus` stays unchanged, see [If the migration checks fail](#if-the-migration-checks-fail).
- The database is then migrated: tables and columns named `npmplus_*` become `npmpro_*`. NPMplus images cannot use the migrated database.
- Certificates that used the same DNS key become one credential, and all host configs are regenerated once.
- **Avatars:** uploaded avatars and cached Gravatar images move to `/data/public` at the first start; the backup folder keeps the originals.

## If you ran the develop image

<details>
<summary>What changes for data of the develop image (<code>zoeyvid/npmplus:develop</code>)</summary>

The first start converts the data. NPMpro first saves a copy of the database in `/data/backups/database` (SQLite, `develop-conversion-<date>-v<version>.sqlite`; delete it yourself), then converts and migrates it.

- **Everyone signs in again** once, because the sessions saved there have no counterpart in NPMpro.
- **Proxy buffering:** the six response buffering modes are kept as they are.
- **Dates** are stored in the container's time zone (`TZ`). On MySQL without time zone tables, dates from the other daylight saving season can come back one hour off: load them before the first start (`mysql_tzinfo_to_sql /usr/share/zoneinfo | mysql -u root mysql`). SQLite and PostgreSQL are not affected.
- **Kept:** the administrator role, the default site, custom locations, the CrowdSec AppSec and request buffering switches, the DNS challenge of certificates and the saved GoAccess statistics.
- **Tinyauth:** hosts and locations stay protected. NPMpro always passes Tinyauth's `Authorization` header to your service, also where the develop image did not (its `tinyauth` choice since 2026-12-28).
- **`$` locations:** a custom location of the `$` type becomes a prefix location whose path begins with `$` (`$` with `/api` becomes `$/api`). nginx matches it the same way. The log names each one. A location whose path would pass 255 characters is kept as it is: change its path before you save that host.
- **Dummy certificate:** NPMpro has none. A host that used it is turned off, because it would answer without TLS and without asking for a client certificate. The log names each one, also a host that was off already: choose a certificate before you enable it.
- **Load balancing:** a shared upstream becomes part of every proxy host, custom location and stream that used it, because NPMpro keeps the servers in the host (see [Load balancing](Load-balancing)). An upstream no host used is not kept. The log names each one, with "check:" when something is not the same:
  - A sticky cookie becomes IP hash, or is dropped when the group has backup servers or uses a hash.
  - Least time becomes least connections, random becomes random two, and a hash key NPMpro does not offer becomes the client address.
  - A draining server is marked down, and servers found through SRV records are left out. A group of only such servers keeps their names: set the port by hand.
  - An auth request that used an upstream gets the address of one of its servers.
- **`AUTH_REQUEST_*_UPSTREAM` with an `up_` name:** NPMpro has no such upstreams. Put `http://host:port` there before the first start. The same goes for an `up_` name in an advanced config or in `/data/custom_nginx`: write the address, or a custom upstream (`cu_`) of your own.
- **Country rules** of access lists are kept with their answer (403 or no answer). NPMpro downloads its own country database about a minute after the first start. Until that download has worked, the country rules let everyone pass. Private and local addresses always pass here, so block them with an IP rule. A host with several access lists has to pass the country rules of each one (see [Geoblocking](Security-Geoblocking)). To use your own GeoLite2 files, put them in `/data/goaccess/geoip` and set `GEOIP_PROVIDER=maxmind`.
- **Groups, names and notes:** groups stay, and a stream keeps its name as its description. Notes of a host become its description, one line of at most 255 characters. The notes of a stream that has a name, and the group and notes of an access list, are not kept.
- **Audit log:** the entries stay, without the IP address and browser.
- **A newer develop image:** NPMpro knows the develop image up to 2026-12-29. If the database lists migrations NPMpro does not know, the container does not start and the log names them. The same goes for an Auth Request choice NPMpro does not know, since that host would be open. No data is changed. Use a newer NPMpro, or go back as described in [Going back to NPMplus](#going-back-to-npmplus).

</details>

## After the upgrade

- The host path of the volume does not matter. Keep `/opt/npmplus`, or rename it to `/opt/npmpro` while the container is stopped and change the volume line in `compose.yaml` to `/opt/npmpro:/data`.
- Everyone signs in once more after the first start, unless you keep the `COOKIE_SECRET` you already set. After that, a restart keeps users signed in. An OIDC login that is in progress during the upgrade has to be started again.
- Once everything works, delete `/data/npmplus.backup-<date>`: it holds the old database with the DNS provider credentials in plaintext (NPMpro stores them encrypted) and the old signing key. The same goes for the database copies in `/data/backups/database` made before the upgrade. The log reminds you at every start until then.

## CrowdSec set up with the old log type

- A setup with the collection `ZoeyVid/npmplus` and `type: npmplus` in the acquisition file keeps working for the classic log format, so keep **Log format** on **Classic**. It reads `access.log` only, not the JSON format, and with the error log added it counts a failed basic auth twice. To switch, put `TheBlackBush/npmpro` in `COLLECTIONS` in place of `ZoeyVid/npmplus` (or run `docker exec crowdsec cscli collections install TheBlackBush/npmpro`), change the type line to `type: npmpro` as in [CrowdSec: Install, step 4](CrowdSec-Install#4-create-the-acquisition-file), and restart CrowdSec. A leftover `ZoeyVid/npmplus` does no harm: its parser reads only `type: npmplus`.
- On CrowdSec older than 1.8.2, whose hub does not have the collection, the script `scripts/crowdsec-npmpro.sh` does the switch: it installs the NPMpro items as local items and changes `type: npmplus` to `type: npmpro` in the acquisition files, see [Local NPMpro items](CrowdSec-Log-format#local-npmpro-items-older-crowdsec).

## Going back to NPMplus

Stop the container, move `/data/npmpro` away, rename `/data/npmplus.backup-<date>` back to `/data/npmplus` and start the image `zoeyvid/npmplus`. This restores SQLite installs, whose database lives in that folder. With an external database, also restore the dump you made before upgrading.

## If the migration checks fail

NPMpro checks the copy of `/data/npmplus` before it uses it. If a check fails, the container waits, the log says why, and `/data/npmplus` stays unchanged.

- If both `/data/npmplus` and `/data/npmpro` exist, NPMpro keeps `/data/npmpro`, unless `/data/npmplus/database.sqlite` is newer. Then it changes nothing: move the folder you do not want out of `/data` and start again.
- The copy needs free space of the size of `/data/npmplus` plus 10%, otherwise it stops with "not enough free space".
- A symbolic link in place of either folder is refused: replace it with the folder.
