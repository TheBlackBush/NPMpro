# Upgrading from NPMplus

NPMpro can take over an existing NPMplus data volume. Paths like `/data/...` are paths inside the container; on the host, `/data` is the folder you mounted to it (for example `/opt/npmplus`).

## Before you start

- Make a backup of the data folder (`cp -a` of the stopped container's folder is enough).
- With an external database (MySQL/MariaDB via `DB_MYSQL_*`, Postgres via `DB_POSTGRES_*`), dump the database. It is renamed in place and is not part of the data folder backup. External databases need MySQL 8.0 or later or MariaDB 10.5.2 or later for this upgrade (Settings, Database moves need MariaDB 10.6 or later); any supported Postgres version works.
- Take the [compose.yaml](https://github.com/TheBlackBush/NPMpro/blob/develop/compose.yaml) of NPMpro and keep your volume path and variables. Variables that NPMpro no longer supports stop the container with a message: see [Removed variables](Upgrade-notes#removed-variables).

## What happens on the first start

- NPMpro copies `/data/npmplus` to `/data/npmpro`, checks the copy (content comparison and, for SQLite, a database integrity check) and renames the old folder to `/data/npmplus.backup-<date>`, with a `MOVED-TO-NPMPRO.txt` note inside.
- If a check fails, the container stops starting and waits, showing the reason in the logs, and `/data/npmplus` stays unchanged.
- If both `/data/npmplus` and `/data/npmpro` exist, NPMpro keeps `/data/npmpro`, unless `/data/npmplus/database.sqlite` is newer: then it changes nothing, waits, and asks you to move the folder you do not want out of `/data`.
- The database is then migrated: tables and columns named `npmplus_*` become `npmpro_*`. NPMplus images cannot use the migrated database.
- Certificates that used the same DNS key, written in different ways, become one credential.
- All host configs are regenerated once.
- **Avatars:** uploaded avatars and cached Gravatar images move to `/data/public` at the first start; the backup folder keeps the originals.

## Data of an older develop image database

Data of the develop image (`zoeyvid/npmplus:develop`) is converted at the first start too. NPMpro first saves a copy of the database in `/data/backups/database` (SQLite, `develop-conversion-<date>-v<version>.sqlite`: taken once, also when a start fails and retries, and not pruned with the newest-5 copies; delete it yourself), then turns it into the form of a release image and migrates it like one. The log lists what changed.

- **Everyone signs in again** once: sessions revoked in NPMplus have no counterpart in NPMpro, so every session ends.
- **Proxy buffering:** NPMpro knows on and off. `off_auto` and `off_forced` become off, `on_auto`, `on_forced`, `ram_only_auto` and `ram_only_forced` become on. The log names every proxy host and location whose mode had no exact counterpart.
- **Dates** (created, modified, certificate expiry) are stored in the container's time zone again (`TZ`). With the default UTC nothing changes. On MySQL whose server has no time zone tables loaded, NPMpro uses the zone's current offset, so dates from the other daylight saving season can come back one hour off; load the tables before the first start (`mysql_tzinfo_to_sql /usr/share/zoneinfo | mysql -u root mysql`) to avoid it. SQLite and PostgreSQL are not affected.
- **Administrators** keep the admin role; the default site, custom locations, CrowdSec AppSec and request buffering switches, and the DNS challenge of certificates are carried over.
- **`$` locations:** a custom location of the develop image's `$` type becomes a prefix location whose path begins with `$` (`$` with `/api` becomes the path `$/api`). nginx matches it as before, and the host saves again. The log names each one. A location whose path would then pass 255 characters is kept as it is and named in the log; change its path before you save that host.
- **A newer develop image:** if the database lists migrations NPMpro does not know, the container does not start and the log names them. No data is changed. Start the image that wrote them, or restore a backup.

## After the upgrade

- The host path of the volume does not matter to NPMpro. You can keep `/opt/npmplus`, or rename it to `/opt/npmpro` while the container is stopped and change the volume line in `compose.yaml` to match (`/opt/npmpro:/data`).
- Everyone signs in once more after the first start, unless you keep the `COOKIE_SECRET` you already set. After that, a restart keeps users signed in. An OIDC login that is in progress during the upgrade has to be started again.
- Many variables are now settings in the web UI. Your variables keep working and lock their fields; remove them from `compose.yaml` when you prefer to manage the setting in the UI.
- Once everything works, delete `/data/npmplus.backup-<date>`: it holds the NPMplus database with the DNS provider credentials in plaintext (NPMpro stores them encrypted) and the old signing key. The same goes for the database copies in `/data/backups/database` made before the upgrade. Until then the container log reminds you on every start.

## CrowdSec set up with the old log type

- A setup with the collection `ZoeyVid/npmplus` and `type: npmplus` in the acquisition file keeps working for the classic log format, so keep **Log format** on **Classic**. It reads `access.log` only, not the JSON format, and with the error log added it counts a failed basic auth twice. To switch, put `TheBlackBush/npmpro` in `COLLECTIONS` in place of `ZoeyVid/npmplus` (or run `docker exec crowdsec cscli collections install TheBlackBush/npmpro`), change the type line to `type: npmpro` as in [CrowdSec: Install, step 4](CrowdSec-Install#4-create-the-acquisition-file), and restart CrowdSec. A leftover `ZoeyVid/npmplus` does no harm: its parser reads only `type: npmplus`.
- When CrowdSec cannot reach the hub, the script `scripts/crowdsec-npmpro.sh` does the switch: it installs the NPMpro items as local items and changes `type: npmplus` to `type: npmpro` in the acquisition files, see [Local NPMpro items](CrowdSec-Log-format#local-npmpro-items-without-the-hub).

## Going back to NPMplus

Stop the container, move `/data/npmpro` away, rename `/data/npmplus.backup-<date>` back to `/data/npmplus` and start the NPMplus image. This only restores SQLite installs, because their database lives in that folder. With an external database, also restore the dump you made before upgrading.

If the migration checks fail, see [Troubleshooting](Troubleshooting#npmplus-migration-checks-fail).

## NPMplus migration checks fail

When NPMpro takes over an NPMplus volume, it checks the copy of `/data/npmplus` before it uses it. If a check fails, the container waits and the log says why; `/data/npmplus` stays unchanged.

- If both `/data/npmplus` and `/data/npmpro` exist and `/data/npmplus/database.sqlite` is newer, NPMpro does not choose: move the folder you do not want out of `/data` and start again.
- The move needs free space of the size of `/data/npmplus` plus 10%; otherwise it stops with "not enough free space".

See [Upgrading from NPMplus](Upgrading-from-NPMplus).
