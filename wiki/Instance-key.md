# Instance key

Part of [Configuration](Configuration).

## The instance key

The instance key seals the secrets NPMpro stores: the values of saved DNS credentials and Dynamic DNS records, the mail password, the OIDC client secret, the MaxMind license key, the CrowdSec API key and captcha secret, webhook URLs and signing secrets, backup schedule passphrases, ACME EAB keys, two-factor secrets, the key behind the unique visitor hashes, and the password in `database.json`. Someone with a copy of the database and the key can read them. Someone with the database alone cannot.

By default the key is the file `/data/npmpro/secret.key`, so a copy of `/data` holds both. To keep them apart, set `SECRET_KEY` (or `SECRET_KEY_FILE`, for a Docker secret) and delete the key file: the key is then only in your compose secrets. A copy of the data folder does not open the secrets only when `/data/npmpro/retired-keys/` holds no key either: a rotation with a key file leaves the old keys there, so delete that folder too when you do not need those keys for old backups. See [Configuration](Configuration#secret_key).

At every start NPMpro checks that the key opens the saved secrets and refuses to start otherwise, so a lost key is never replaced by a new one without you knowing, see [The start check](Configuration#the-start-check). The command `secret-key.js` runs inside the container:

```bash
docker exec npmpro secret-key.js status
docker exec npmpro secret-key.js rotate
docker exec -it npmpro secret-key.js forget
```

It works while the start is refused. `status` shows where the key comes from, its id (a short hash, not the key), how many saved secrets of each kind exist and how many the key opens, whether `database.json` opens, the retired keys and how many instance backups are current, retired or unknown. The database it works on is shown first. It prints names, counts and ids, never a key or a value.

### Rotating the key

`rotate` replaces the key and seals every saved secret again, and the password in `database.json`. Before it changes anything it checks that the current key opens everything, so a rotation is refused while a value cannot be opened (run `forget` first). It then:

1. stops the backend for a moment (nginx keeps serving your hosts, only the web UI and the API are down);
2. writes `/data/backups/database/secret-key-<stamp>.json` (mode 600), a list of every saved sealed value as it was, with the id of the old key;
3. changes all values in one database transaction;
4. replaces `secret.key`, the check file and `database.json` and starts the backend again.

**With the key file** it makes the new key itself and keeps the old one in `/data/npmpro/retired-keys/<stamp>.key`, so automatic and scheduled backups made with the old key still restore and the JSON backup of the rotation can be put back. The key stays there while an instance backup or a `secret-key-*.json` backup needs it, see [Backup and restore](Backup-and-restore#instance-key-backups-and-a-rotation).

**With `SECRET_KEY`** you give the new key on stdin, as one line of base64. Nothing is written into `/data`, so no old key is kept there. The backend stays stopped after the rotation: put the new key in `SECRET_KEY` (or the file `SECRET_KEY_FILE` names) and recreate the container (a changed file needs only a restart). When saved secrets exist, the old key is refused at the next start with the message about a finished rotation (with none saved, the leftovers of the rotation are discarded and the old key just starts).

```bash
openssl rand -base64 32 | tee new-key.txt | docker exec -i npmpro secret-key.js rotate
```

Instance backups that were made with the old key no longer restore on this instance after an env key rotation. `rotate` names them first and asks you to run it again with `--yes`. Passphrase backups and backups without secrets are not affected.

When the process stops halfway (a crash, a power cut), nothing is lost: before the database change the old state stays, after it the next start finishes the rotation. If a rotation went wrong in another way, the JSON backup and the retired key put the old state back, see [Troubleshooting](Troubleshooting#putting-the-old-state-back-after-a-rotation).

## SECRET_KEY

`SECRET_KEY` is the instance key: the key that seals the stored secrets (DNS credential values, the mail password, the OIDC client secret, webhook URLs and signing secrets, two-factor secrets and others, the full list is in [Security](Security#the-instance-key)) and the password in `database.json`. It is a startup variable without a field in the web UI. Without it the key is a file in the data folder (see `NPMPRO_SECRET_KEY_FILE` below). Set it to keep the key out of `/data`, so that a copy of the data folder does not hold the key that opens its secrets.

- **The value** is standard base64 of exactly 32 bytes. Make one with `openssl rand -base64 32`. Any other value stops the start with "The SECRET_KEY variable (or the file SECRET_KEY_FILE names) must be standard base64 of exactly 32 bytes (openssl rand -base64 32)".
- **`SECRET_KEY_FILE`** reads the value from a file, as for the other secrets, see [Secrets from files](Configuration#secrets-from-files). Set only one of the two: both set stops the start with "SECRET_KEY and SECRET_KEY_FILE are both set: set only one of them." The file must be outside the data folder, for example a Compose secret.
- **Which key is used:** `SECRET_KEY` (or the file it names) when it is set. Otherwise the key file. A new install with neither creates the key file at its first start. The Environment page shows only whether `SECRET_KEY` is set.
- **A key file next to `SECRET_KEY`** is ignored, also when it is not a valid key (the log says so). When it holds the same key, the log warns: "The SECRET_KEY variable is set and <path> holds the same key: delete the file so a copy of /data does not hold the key".
- **Moving an install from the key file to `SECRET_KEY`:** set `SECRET_KEY` to the key file's content as base64 (`base64 -w0 npmpro/secret.key`, run in the data folder on the host), recreate the container, check with `docker exec npmpro secret-key.js status`, then delete the key file and the folder `npmpro/retired-keys` only if you do not need the old keys (see [Backup and restore](Backup-and-restore#instance-key-backups-and-a-rotation)). A backup that was made with the key keeps opening, because it is the same key.
- **Changing the key** is `secret-key.js rotate`, see [Security](Security#rotating-the-key). Changing `SECRET_KEY` by hand to another value makes the start refuse it, see below.

### The start check

NPMpro checks at every start that the key opens the saved secrets, and it never creates a new key where one is lost. The check file `/data/npmpro/secret-key.check` holds a small sealed text that only the key opens. At the start:

- **A new install** (no saved secret, no check file) creates the key file, unless `SECRET_KEY` is set, and writes the check file.
- **An install from before this check** (saved secrets, no check file) must have a key that opens them. It then gets its check file. A key that does not open them stops the start.
- **A key that cannot open the saved secrets** stops the start. The backend does not come up and logs: "The instance key (<source>) cannot open the saved secrets. Put back the right key, or run secret-key.js forget to clear the secrets this key cannot open". `<source>` is `SECRET_KEY` or the path of the key file. The same check covers the password in `database.json`.
- **A missing key file** with saved secrets stops the start: "The instance key file <path> is missing and saved secrets exist. Put back the key file, or run secret-key.js forget to clear the saved secrets".
- **A missing key file** with a check file but no saved secret stops the start too, since the check file shows that a key was in use: "The instance key file <path> is missing. No saved secret needs it, but the check file <path> shows a key was in use: put back the key file, or run secret-key.js forget to make a new key". `forget` then has nothing to clear: it makes a new key file and check file, and the next start passes.
- **An old `SECRET_KEY` after a rotation** stops the start with "The instance key (SECRET_KEY) cannot open the saved secrets: a key rotation finished. Set the SECRET_KEY variable to the new key and recreate the container".
- **A rotation that stopped halfway** is finished or undone, see [Security](Security#rotating-the-key). The log says "Finished an interrupted key rotation" or "Removed the files of an unfinished key rotation".

While the start is refused the container stays up, so `docker exec` works. The way out is in [Troubleshooting](Troubleshooting#the-instance-key-is-refused).

## NPMPRO_SECRET_KEY_FILE

`NPMPRO_SECRET_KEY_FILE` is the path of the instance key file. It is a startup variable without a field in the web UI, and without it the key file is `/data/npmpro/secret.key`. The file holds the 32 bytes of the key and has mode 600. Set the variable only to keep the key file outside the data folder. Keep the key file with your backups of the data: without it the sealed values cannot be read (see [Database](Database)). It is a path, not the file form of a secret: for the key itself use `SECRET_KEY_FILE` above. `SECRET_KEY` wins over it.

NPMpro named the file `/data/npmpro/dns-credentials.key` in earlier versions. At the first start it renames that file to `secret.key` and logs "Renamed the instance key dns-credentials.key to secret.key". A copy of `/data` with the old name works the same way. When both names exist with the same key, the old one is removed. When both exist with different keys, the start stops: "Both /data/npmpro/secret.key and /data/npmpro/dns-credentials.key exist and hold different keys. Keep the right one and remove the other". With `NPMPRO_SECRET_KEY_FILE` set nothing is renamed.
