# Instance key

Who needs this: everyone who backs up or moves NPMpro. The instance key decides whether a copy of your data can open the secrets in it, and losing the key loses those secrets.

Used by [Configuration](Configuration), [Backup and restore](Backup-and-restore#instance-key-backups-and-a-rotation) and [Troubleshooting](Troubleshooting-Instance-key#the-instance-key-is-refused).

## The instance key

The instance key seals the secrets NPMpro stores:

- the values of saved DNS credentials and Dynamic DNS records
- the mail password, the OIDC client secret, the MaxMind license key, the CrowdSec API key and captcha secret
- webhook URLs and signing secrets, backup schedule passphrases and ACME EAB keys
- two-factor secrets and the key behind the unique visitor hashes
- the password in `database.json`

Someone with a copy of the database and the key can read them. Someone with the database alone cannot.

By default the key is the file `/data/npmpro/secret.key` (mode 600), so a copy of `/data` holds both. To keep them apart, set [`SECRET_KEY`](#secret_key) and delete the key file: the key is then only in `compose.yaml` or your Compose secret. Delete `/data/npmpro/retired-keys/` too when you do not need those keys for old backups, because a rotation with a key file leaves the old keys there.

Keep a copy of the key in a safe place of its own: without it a backup of the data cannot open its sealed values. NPMpro never replaces a lost key by a new one without you knowing, see [The start check](#the-start-check).

The command `secret-key.js` runs inside the container, also while the start is refused:

```bash
docker exec npmpro secret-key.js status
docker exec npmpro secret-key.js rotate
docker exec -it npmpro secret-key.js forget
```

- **`status`** shows where the key comes from, its id (a short hash, not the key), how many saved secrets of each kind exist and how many the key opens, whether `database.json` opens, the retired keys, and how many instance backups are current, retired or unknown. It never prints a key or a value.
- **`rotate`** replaces the key, see [Rotating the key](#rotating-the-key).
- **`forget`** clears the saved secrets the key cannot open, for a key that is lost. It asks you to type `forget`, or takes `--yes`.

## SECRET_KEY

`SECRET_KEY` is a startup variable without a field in the web UI. Without it the key is the file described above. Set it to keep the key out of `/data`.

- **The value** is standard base64 of exactly 32 bytes: `openssl rand -base64 32`. Any other value stops the start with "The SECRET_KEY variable (or the file SECRET_KEY_FILE names) must be standard base64 of exactly 32 bytes (openssl rand -base64 32)".
- **`SECRET_KEY_FILE`** reads the value from a file, see [Secrets from files](Configuration-Secrets-from-files#secrets-from-files). Set only one of the two. The file must be outside the data folder, for example a Compose secret.
- **Which key is used:** `SECRET_KEY` (or the file it names) when it is set, otherwise the key file. A new install with neither creates the key file at its first start. The Environment page shows only whether `SECRET_KEY` is set.
- **A key file next to `SECRET_KEY`** is ignored. When it holds the same key, the log warns you to delete it.
- **Changing the key** is `secret-key.js rotate`. Changing `SECRET_KEY` by hand to another value makes the start refuse it.

To move an install from the key file to `SECRET_KEY`:

1. Set `SECRET_KEY` to the key file's content as base64: `base64 -w0 npmpro/secret.key`, run in the data folder on the host.
2. Recreate the container and check it with `docker exec npmpro secret-key.js status`.
3. Delete the key file, and the folder `npmpro/retired-keys` only if you do not need the old keys, see [Backup and restore](Backup-and-restore#instance-key-backups-and-a-rotation).

A backup made before the move keeps opening, because it is the same key.

## NPMPRO_SECRET_KEY_FILE

`NPMPRO_SECRET_KEY_FILE` is the path of the key file, `/data/npmpro/secret.key` without it. It is a startup variable without a field in the web UI. Set it only to keep the key file outside the data folder. It is a path, not the file form of a secret: for the key itself use `SECRET_KEY_FILE`. `SECRET_KEY` wins over it.

A key file named `/data/npmpro/dns-credentials.key` is renamed to `secret.key` at the first start. When both names exist with different keys, the start stops until you remove the wrong one. With `NPMPRO_SECRET_KEY_FILE` set nothing is renamed.

## The start check

At every start NPMpro checks that the key opens the saved secrets, using the check file `/data/npmpro/secret-key.check`. The start is refused in these cases:

- the key cannot open the saved secrets, or the password in `database.json`
- the key file is missing while saved secrets exist, or while a check file shows a key was in use
- `SECRET_KEY` still holds the old key after a rotation

A rotation that stopped halfway is finished or undone at the next start, and the log says which.

A new install creates the key file (unless `SECRET_KEY` is set) and the check file. While the start is refused the container stays up, so `docker exec` works. The log message names the cause and the way out is in [Troubleshooting](Troubleshooting-Instance-key#the-instance-key-is-refused).

## Rotating the key

`rotate` replaces the key and seals every saved secret again, and the password in `database.json`. It checks first that the current key opens everything, so a rotation is refused while a value cannot be opened: run `forget` first. Then it stops the backend for a moment (nginx keeps serving your hosts, only the web UI and the API are down), saves a JSON backup of the old state to `/data/backups/database/` (mode 600), changes all values in one database transaction and starts the backend again.

**With the key file** NPMpro makes the new key itself and keeps the old one in `/data/npmpro/retired-keys/`. Automatic and scheduled backups made with the old key still restore, and the JSON backup of the rotation can be put back. The old key stays there while an instance backup or a rotation backup needs it, see [Backup and restore](Backup-and-restore#instance-key-backups-and-a-rotation).

**With `SECRET_KEY`** you give the new key on stdin, as one line of base64. Nothing is written into `/data`, so no old key is kept there. The backend stays stopped: put the new key in `SECRET_KEY` (or the file `SECRET_KEY_FILE` names) and recreate the container (a changed file needs only a restart).

```bash
openssl rand -base64 32 | tee new-key.txt | docker exec -i npmpro secret-key.js rotate
```

With `SECRET_KEY`, instance backups made with the old key no longer restore on this instance after the rotation. `rotate` names them first and asks you to run it again with `--yes`. Passphrase backups and backups without secrets are not affected.

When the process stops halfway (a crash, a power cut), nothing is lost: before the database change the old state stays, after it the next start finishes the rotation. If a rotation went wrong in another way, the JSON backup and the retired key put the old state back, see [Troubleshooting](Troubleshooting-Instance-key#putting-the-old-state-back-after-a-rotation).
