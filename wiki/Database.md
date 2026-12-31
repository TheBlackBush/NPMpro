# Database

NPMpro keeps its hosts, certificates, users, settings, the audit log and the traffic statistics in a database. By default and recommended this is SQLite, one file in the data folder (`/data/npmpro/database.sqlite`). MySQL, MariaDB and PostgreSQL work (MySQL and PostgreSQL are tested in CI). Administrators move an instance between them under Settings, Database.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/database-move-dark.png">
  <img alt="Settings, Database, with the database in use and the form to move to another one" src="images/database-move-light.png" width="720">
</picture>

## What the section shows

**Database in use** names the engine and its version, where it is, its size and the **Source** of the connection:
- **Default:** the SQLite file `/data/npmpro/database.sqlite`.
- **Database settings file:** `/data/npmpro/database.json`, written by a move.
- **Environment:** the `DB_MYSQL_*` or `DB_POSTGRES_*` variables.

After a move it also says when and from which engine NPMpro was moved.

A [takeover of an older installation](Migrating-from-Nginx-Proxy-Manager#with-the-wizard) can start this move for you.

## Requirements for a move

| Engine | Minimum |
|---|---|
| MySQL | 8.0 (8.x users made with `caching_sha2_password` need `DB_MYSQL_SSL=true` or a `mysql_native_password` user) |
| MariaDB | 10.6 |
| PostgreSQL | 15 (tested with 19, the version in CI) |

An older server is refused. Also needed:
- An **empty** database on the server and a user that may create and drop tables in it. Create both first: [Create the database and its user](#create-the-database-and-its-user).
- The NPMpro container must reach the server. With `network_mode: host` that is the server's address as seen from the host.
- For SQLite as the target nothing is needed: a move to SQLite creates a new file `/data/npmpro/database-<date>.sqlite`.

## Create the database and its user

Run these commands on the database server as its administrator. They create a database `npmpro` and a user `npmpro` that has rights on this database only. Replace `change-this-password` with a password of your own.

### PostgreSQL

Open the SQL prompt, for a server in Docker with `docker exec -it <container> psql -U postgres` (or the user set in `POSTGRES_USER`), and run:

```sql
CREATE USER npmpro WITH PASSWORD 'change-this-password';
CREATE DATABASE npmpro OWNER npmpro;
```

The user must own the database: since PostgreSQL 15 a user that only has rights on the database cannot create tables in it.

### MySQL and MariaDB

Open the SQL prompt, for a server in Docker with `docker exec -it <container> mariadb -u root -p` (MySQL: `mysql` instead of `mariadb`), and run:

```sql
CREATE DATABASE npmpro CHARACTER SET utf8mb4;
CREATE USER 'npmpro'@'%' IDENTIFIED BY 'change-this-password';
GRANT ALL PRIVILEGES ON npmpro.* TO 'npmpro'@'%';
```

`'%'` lets the user connect from any address. To allow only your network, write for example `'npmpro'@'192.168.1.%'` in both lines.

With MySQL 8 turn on **Use TLS** in the form. When the server uses its own certificate, as the official image does, turn off **Check the server certificate** and **Check the server name**.

### Empty the database again

After a failed move, delete the database and create it again. The user stays.

PostgreSQL:

```sql
DROP DATABASE npmpro;
CREATE DATABASE npmpro OWNER npmpro;
```

MySQL and MariaDB:

```sql
DROP DATABASE npmpro;
CREATE DATABASE npmpro CHARACTER SET utf8mb4;
```

## Moving to another database

1. Under **Move to another database**, choose the **Engine** and enter **Host**, **Port**, **Database name**, **User** and **Password**. Turn on **Use TLS** if the server needs it (MySQL and MariaDB also offer **Check the server certificate** and **Check the server name**).
2. Click **Test connection**. NPMpro connects (10 second limit) and checks the version, that the database is empty, that the user can create tables, and that it is not the database in use. The test changes nothing on the target.
3. Click **Move**, type the engine name the window asks for and click **Move now**.

The window shows each step:

1. **Pause changes:** NPMpro refuses changes from every tab and user until the move is over ("A database move is in progress. Try again when it is done."), and a banner says so. Signing in and your sites keep working.
2. **Safety backup:** an automatic backup of everything into `/data/backups/auto` (see [Backup and restore](Backup-and-restore#stored-backups)).
3. **Create the tables** on the target.
4. **Copy the rows** of every table, with progress per table.
5. **Check the copy:** row counts and samples are compared.
6. **Switch and restart:** NPMpro writes the new connection to `/data/npmpro/database.json` and restarts on the new database. nginx keeps serving during the restart.

The page reloads when NPMpro answers again, and you stay signed in. If NPMpro does not answer within 2 minutes, reload the page and read `docker logs npmpro`.

## When a move fails

If a step before the switch fails, NPMpro stays on the database it was using, changes are allowed again, the window names the step that stopped, and the audit log gets a "move failed" entry. `docker logs npmpro` has the details.

- **"The target database is not empty":** a move only starts on an empty database. A failed move leaves its tables and rows on the target, so [empty the database](#empty-the-database-again) before you try again.
- **"The database server is too old":** NPMpro needs MySQL 8.0, MariaDB 10.6 or PostgreSQL 15 or newer.
- **"The user cannot create and drop tables in the target database":** grant the user these rights, see [Create the database and its user](#create-the-database-and-its-user).
- **"Could not connect to the target database"** or **"The database did not answer within 10 seconds":** check host, port, user, password and TLS, and that the server is reachable from the NPMpro container.
- **"Changes that started before the database move are still running"** or **"A background task that writes to the database is still running":** try again a moment later.

A leftover SQLite file from a failed move does not block the next one. Delete it to free the space.

## The connection file and the way back

After a move NPMpro reads its connection from `/data/npmpro/database.json`. The database in use before the move is never changed or deleted, so it is your way back:

- Delete or rename `database.json` and restart the container. NPMpro starts on the default SQLite file `/data/npmpro/database.sqlite` again.
- That file holds the data as it was when the move started. To keep later changes, move back to SQLite from Settings, Database (a new file with the current data), or restore a backup of the new database after going back.

`database.json` holds the password encrypted by the instance key. Keep the two together, because without the key NPMpro cannot read the password and does not start (see [Instance key](Instance-key)).

NPMpro never falls back to SQLite on its own. When `database.json` is damaged or was edited by hand, NPMpro does not start and logs:

```
Could not use /data/npmpro/database.json: <reason>. Delete or rename it and restart NPMpro to start on the default SQLite database /data/npmpro/database.sqlite.
```

**What to do:** put back the right `database.json`, or rename it and restart. If the file is fine but its password cannot be opened, the log shows the message of the instance key instead, see [The instance key is refused](Troubleshooting-Instance-key#the-instance-key-is-refused).

## Database backup and restore

With SQLite, NPMpro copies the database to `/data/backups/database` before it runs database migrations (the newest 5 copies are kept). To go back to the previous image:

1. Stop the container.
2. Replace `/data/npmpro/database.sqlite` (after a move to SQLite: the file named in `/data/npmpro/database.json`) with the backup, and remove the `-wal` and `-shm` files next to it (for example `database.sqlite-wal` and `database.sqlite-shm`).
3. Start the previous image.

For your hosts, certificates, users and settings use Settings, Backup and restore (see [Backup and restore](Backup-and-restore)). For a copy of everything, stop the container and copy the whole data folder, with the instance key (see [Instance key](Instance-key)).

## Environment variables

`DB_MYSQL_*` or `DB_POSTGRES_*` variables in `compose.yaml` always win over `database.json`, and the section is read-only ("The connection comes from the environment"). To move such an instance:

1. Make a backup with secrets under Settings, Backup and restore and download it.
2. Change the variables to the new database (or remove them to use SQLite) and recreate the container.
3. Sign in on the new database (an empty database starts with the setup page, which creates the first administrator only from a local address; otherwise set `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD`, see [Quick setup](Quick-setup#3-sign-in-the-first-time)) and restore the backup.

The user names and passwords can come from files instead (`DB_MYSQL_USER_FILE`, `DB_MYSQL_PASSWORD_FILE`, `DB_POSTGRES_USER_FILE`, `DB_POSTGRES_PASSWORD_FILE`), see [Secrets from files](Configuration-Secrets-from-files#secrets-from-files).

## Error messages

- **"MySQL refused the sign-in over an unencrypted connection: set DB_MYSQL_SSL=true (and DB_MYSQL_SSL_REJECT_UNAUTHORIZED=false for its own certificate)"** (startup retry log, HTTP 503): MySQL 8 with a `caching_sha2_password` user and no TLS. **What to do:** set `DB_MYSQL_SSL=true` (add `DB_MYSQL_SSL_REJECT_UNAUTHORIZED=false` when the server uses its own certificate), or use a `mysql_native_password` user.
- **"The data folder is full: free space and try again"** (HTTP 507): the disk under `/data` is full. **What to do:** free space.
- **"The database is busy: try again"** (HTTP 503): SQLite is locked by another writer. **What to do:** try again in a moment.

## Moving PostgreSQL to a new major version

PostgreSQL cannot open the data of an older major version (for example 18 to 19). To move to a new major:

1. Stop NPMpro, so nothing writes to the database.
2. Dump the database from the old server: `pg_dump -U <user> -d <database> -Fc -f npmpro.dump`.
3. Start the new server on a new, empty data folder, create the user and an empty database, and restore: `pg_restore -U <user> -d <database> --no-owner npmpro.dump`.
4. Start NPMpro again. The connection settings stay the same when the new server keeps the host, port, user and database name.

The official `postgres` image keeps its data in `/var/lib/postgresql/<major>/docker` from version 18 on. Mount the volume at `/var/lib/postgresql`: the old path `/var/lib/postgresql/data` does not hold the data of 18 and newer.

## MySQL and MariaDB time zone

MySQL and MariaDB connections use the container's time zone (`TZ`) for their session, also a connection set with `DB_MYSQL_*`, so the times the database writes match the times NPMpro writes.

When the server has no time zone tables, NPMpro uses the current UTC offset of `TZ` instead and logs this once. Then restart the container after each daylight saving time change.
