# Database

NPMpro keeps its hosts, certificates, users, settings, the audit log and the traffic statistics in a database. Without any setup this is SQLite, a single file in the data folder (`/data/npmpro/database.sqlite`). SQLite is the default and recommended. MySQL, MariaDB and PostgreSQL work (MySQL and PostgreSQL are tested in CI); Settings, Database moves an instance between them.

You find this under Settings, Database; only administrators see it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/database-move-dark.png">
  <img alt="Settings, Database, with the database in use and the form to move to another one" src="images/database-move-light.png" width="720">
</picture>

## What the section shows

- **Database in use:** the engine and its version, where it is (the file, or host, port and database name), its size, and the **Source** of the connection:
  - **Default:** the SQLite file `/data/npmpro/database.sqlite`
  - **Database settings file:** `/data/npmpro/database.json`, written by a move
  - **Environment:** the `DB_MYSQL_*` or `DB_POSTGRES_*` variables
- After a move it also says when and from which engine NPMpro was moved.
- **Tables:** every table with its number of rows. The card can be collapsed and remembers its state.

## Requirements for a move

- A target database server: MySQL 8.0 or newer, MariaDB 10.6 or newer, or PostgreSQL 15 or newer (tested with PostgreSQL 19, the version in CI). Older servers are refused.
- An **empty** database on it, and a user that may create and drop tables in it. Create both in your database server first; NPMpro does not create the database itself.
- The NPMpro container must reach the server. With `network_mode: host` that is the server's address as seen from the host.
- For SQLite as the target nothing is needed: a move to SQLite always creates a new file `/data/npmpro/database-<date>.sqlite`.

## Moving to another database

1. Under **Move to another database**, choose the **Engine** and enter **Host**, **Port**, **Database name**, **User** and **Password**. Turn on **Use TLS** if the server needs it (for MySQL and MariaDB you can also choose **Check the server certificate** and **Check the server name**).
2. Click **Test connection**. NPMpro connects (with a 10 second limit) and checks the version, that the database is empty, that the user can create tables, and that it is not the database in use. The test changes nothing on the target. With SQLite there is nothing to test.
3. Click **Move**. The window shows how many tables and rows are copied. Type the engine name it asks for and click **Move now**.

The window then shows each step:

1. **Pause changes:** NPMpro refuses changes until the move is over. A banner on every page, also on the login page, says that a database move is in progress. Signing in keeps working, and your sites keep being served.
2. **Safety backup:** an automatic backup of everything into `/data/backups/auto` (see [Backup and restore](Backup-and-restore#stored-backups)).
3. **Create the tables:** the target gets NPMpro's tables.
4. **Copy the rows:** every row of every table is copied, with progress per table: hosts, certificates, users, settings, the audit log, traffic statistics and sessions.
5. **Check the copy:** the row counts and samples of the rows are compared.
6. **Switch and restart:** NPMpro writes the new connection to `/data/npmpro/database.json` and restarts on the new database. nginx keeps serving your sites during the restart.

The page reloads when NPMpro answers again; you stay signed in. If NPMpro does not answer within 2 minutes, the window says so: reload the page to check, and read `docker logs npmpro`.

While the move runs, a change made in another tab or by another user is refused with "A database move is in progress. Try again when it is done."

## When a move fails

If any step before the switch fails, NPMpro stays on the database it was using, changes are allowed again, the window names the step that stopped, and the audit log gets a "move failed" entry. Common causes are a wrong password, a server that cannot be reached, a target that is not empty, or a server that is too old.

The target keeps what the move had already created there (tables and rows). Since a move only starts on an empty database, empty or recreate the target database before you try again. A leftover SQLite file from a failed move does not block the next one (each move creates a new file); delete it to free the space.

## Database backup and restore

With SQLite, NPMpro copies the database to `/data/backups/database` before it runs database migrations (the newest 5 copies are kept). To go back to the previous image:

1. Stop the container.
2. Replace `/data/npmpro/database.sqlite` (after a move to SQLite: the file named in `/data/npmpro/database.json`) with the backup and remove the `-wal` and `-shm` files of the same name next to it (for example `database.sqlite-wal` and `database.sqlite-shm`).
3. Start the previous image.

For backups of your hosts, certificates, users and settings use Settings, Backup and restore (see [Backup and restore](Backup-and-restore)). For a copy of everything, stop the container and copy the whole data folder. It includes `/data/npmpro/secret.key`, which encrypts the saved DNS credentials, the OIDC client secret, the MaxMind license key and the unique visitor key (with `SECRET_KEY` the key is in your compose file or secret instead, keep it with your backups too). Without it the credentials, the client secret and the license key have to be entered again.

## The database settings file cannot be used

After a [database move](Database), NPMpro reads its connection from `/data/npmpro/database.json`. If that file is damaged or was edited by hand, NPMpro does not start and logs:

```
Could not use /data/npmpro/database.json: <reason>. Delete or rename it and restart NPMpro to start on the default SQLite database /data/npmpro/database.sqlite.
```

NPMpro never falls back to SQLite on its own. Either put back the right `database.json`, or rename it and restart to go back to the SQLite database as it was before the move. See [Database](Database#the-connection-file-and-the-way-back).

If the file is fine but its password cannot be opened, because the instance key is missing or is not the one that sealed it, the log shows the message of the instance key instead, see [The instance key is refused](Troubleshooting-Instance-key#the-instance-key-is-refused). Put back the key that belongs to the file (they belong together).

## A database move fails

The move window names the step that stopped and NPMpro keeps running on the database it was using. Check:

- **"The target database is not empty":** a move only starts on an empty database. A failed earlier move leaves its tables and rows on the target: drop and recreate the target database, then try again.
- **"The database server is too old":** NPMpro needs MySQL 8.0, MariaDB 10.6 or PostgreSQL 15 or newer.
- **"The user cannot create and drop tables in the target database":** grant the user these rights on the target database.
- **"Could not connect to the target database"** or **"The database did not answer within 10 seconds":** check host, port, user, password and TLS, and that the server is reachable from the NPMpro container.
- **"Changes that started before the database move are still running"** or **"A background task that writes to the database is still running":** try again a moment later.

`docker logs npmpro` has the details. See [Database](Database#when-a-move-fails).

## The connection file and the way back

The database in use before the move is never changed or deleted. It is your way back:

- Delete or rename `/data/npmpro/database.json` and restart the container. NPMpro then starts on the default SQLite file `/data/npmpro/database.sqlite` again.
- That file holds the data as it was when the move started. Changes made afterwards, on the new database, are not in it. To take them along, move back to SQLite from Settings, Database instead (this creates a new SQLite file with the current data), or make a backup on the new database and restore it after going back.

`database.json` holds the connection, with the password encrypted by the instance key (the file `/data/npmpro/secret.key`, or the variable `SECRET_KEY`, see [Instance key](Instance-key#secret_key)). The two belong together: keep and copy them together, because without the key NPMpro cannot read the password and does not start. `secret-key.js rotate` re-seals the password in `database.json` with the new key, and `secret-key.js status` shows whether it opens.

If `database.json` cannot be used (damaged, edited by hand, or the key is missing), NPMpro does not fall back to SQLite. It does not start and logs which file to remove, see [Troubleshooting](#the-database-settings-file-cannot-be-used).

## Environment variables

When `DB_MYSQL_*` or `DB_POSTGRES_*` variables are set in `compose.yaml`, they always win over `database.json`, and the section is read-only ("The connection comes from the environment"). To move such an instance:

1. Make a backup with secrets under Settings, Backup and restore and download it.
2. Change the variables to the new database (or remove them to use SQLite) and recreate the container.
3. Sign in on the new database (an empty database starts with the setup page) and restore the backup under Settings, Backup and restore.

For a MySQL, MariaDB or PostgreSQL connection the Database page and API show the user as set or not set only (`user_set`), never the name, also for connections from the variables (a SQLite connection has no user and no `user_set`); the password is never shown. The user names and passwords can come from files instead: `DB_MYSQL_USER_FILE`, `DB_MYSQL_PASSWORD_FILE`, `DB_POSTGRES_USER_FILE`, `DB_POSTGRES_PASSWORD_FILE`, see [Secrets from files](Configuration-Secrets-from-files#secrets-from-files). The section shows them as coming from the environment, like the plain variables.

## Moving PostgreSQL to a new major version

PostgreSQL cannot open the data of an older major version (for example 18 to 19). To move to a new major:

1. Stop NPMpro, so nothing writes to the database.
2. Dump the database from the old server (with its own `pg_dump` or a newer one): `pg_dump -U <user> -d <database> -Fc -f npmpro.dump`.
3. Start the new server on a new, empty data folder, create the user and an empty database, and restore: `pg_restore -U <user> -d <database> --no-owner npmpro.dump`.
4. Start NPMpro again. The connection settings stay the same when the new server keeps the host, port, user and database name.

The official `postgres` image keeps its data in `/var/lib/postgresql/<major>/docker` from version 18 on (17 and older used `/var/lib/postgresql/data`). Mount the volume at `/var/lib/postgresql`: a volume mounted at the old path `/var/lib/postgresql/data` does not hold the data of 18 and newer.

## MySQL and MariaDB time zone

MySQL and MariaDB connections use the container's time zone (`TZ`) for their session, so the times the database writes match the times NPMpro writes. This applies to every MySQL or MariaDB connection, also one set with `DB_MYSQL_*`. Rows written by an older version while the database server used another zone than `TZ` keep their shifted times.

When the server has no time zone tables, NPMpro uses the current UTC offset of `TZ` instead and logs this once. Then restart the container after each daylight saving time change.

## Password reset

`password-reset.js` (see [Usage: Settings and users](Usage-Settings-and-users#password-and-mfa-reset)) only works on the default SQLite file `/data/npmpro/database.sqlite`. After a move it would change that old file, not the database in use, so it does not help there.
