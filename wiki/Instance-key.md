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
