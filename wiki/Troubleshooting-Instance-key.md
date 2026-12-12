# Troubleshooting: Instance key

Read this when NPMpro does not start and the log names the instance key, or when a key rotation went wrong. Part of [Troubleshooting](Troubleshooting).

## The instance key is refused

NPMpro reads the instance key and checks at every start that it opens the saved secrets (see [The start check](Instance-key#the-start-check)). When the key cannot be read or does not fit, the backend does not start and `docker logs npmpro` shows one of these messages. `<source>` is `SECRET_KEY` or the path of the key file, `<path>` a file path.

| Log message | Meaning | What to do |
| --- | --- | --- |
| `The instance key (<source>) cannot open the saved secrets. Put back the right key, ...` | The key is not the one that sealed the secrets. | Put back the right key, or forget the secrets (below). |
| `The instance key file <path> is missing and saved secrets exist. Put back the key file, ...` | The key file is gone and secrets need it. | Put back the key file, or forget the secrets (below). |
| `The instance key file <path> is missing. No saved secret needs it, but the check file <path> shows a key was in use: ...` | The key file is gone and nothing saved needs it. Nothing is lost. | Run `docker exec npmpro secret-key.js forget`. It makes a new key file and check file and says so. The next start passes. |
| `The instance key (SECRET_KEY) cannot open the saved secrets: a key rotation finished. Set the SECRET_KEY variable to the new key ...` | You rotated a `SECRET_KEY` key and still start with the old one. | Set `SECRET_KEY` to the new key and recreate the container. Nothing else is needed. |
| `Both /data/npmpro/secret.key and /data/npmpro/dns-credentials.key exist and hold different keys. ...` | A copy of an old data folder sits next to a newer one. | Keep the right file and remove the other. |
| `The SECRET_KEY variable (or the file SECRET_KEY_FILE names) must be standard base64 of exactly 32 bytes (openssl rand -base64 32)` | The value is not a valid key. | Fix the value, for example with `openssl rand -base64 32`. |
| `Encryption key <path> cannot be read` | The key file exists but NPMpro cannot open it (owner or mode). | Check the owner and mode of the file in the data folder (NPMpro creates it with mode 600), or put back a copy. |
| `Encryption key <path> is invalid` | The key file does not hold exactly 32 bytes (for example a base64 text put into it). | Put back the original key file. A base64 key belongs in `SECRET_KEY`, see [Instance key](Instance-key#secret_key). |

`docker exec` works while the start is refused, so `docker exec npmpro secret-key.js status` shows where the key comes from and what it opens. The first three messages have two ways out.

1. **Put back the right key.** Restore `/data/npmpro/secret.key` (or the file `NPMPRO_SECRET_KEY_FILE` names) from your backup of the data folder, or set the right `SECRET_KEY`, and restart the container. After a rotation the old key file is in `/data/npmpro/retired-keys/` while its `secret-key-<stamp>.json` backup or an instance backup made with it is kept. Nothing is lost.
2. **Forget the secrets the key cannot open**, for a key that is gone for good:

   ```bash
   docker exec -it npmpro secret-key.js forget
   ```

   The command stops the backend, lists how many values of each kind it will clear and asks you to type `forget` (`--yes` skips the question). It writes `/data/backups/database/secret-key-<stamp>.json` with the values as they were, then clears every saved secret the key cannot open. Values the key does open stay. What it clears:

   - a saved secret is "not set"
   - webhooks and Dynamic DNS records that need a cleared secret are off
   - backup schedules with a stored passphrase are paused
   - saved two-factor secrets are removed (the audit log entry lists their users)
   - an ACME EAB pair is cleared

   It then writes the check file (and a new key file when the key file was missing) and starts the backend. Enter the cleared secrets again in the web UI.

   `forget` refuses when the password in `database.json` cannot be opened, because it cannot make a new database password. Put back the right key, or rename `database.json` to go back to SQLite (see [Database](Database#the-connection-file-and-the-way-back)), and run `forget` after that.

## An interrupted key rotation

A rotation (`secret-key.js rotate`, see [Instance key](Instance-key#rotating-the-key)) that is killed or loses power leaves the files `secret.key.next`, `secret-key.check.next` and `database.json.next` next to the key file. The next start settles it, and the log says which:

- `Finished an interrupted key rotation`: the values had been changed, and the start did the rest of the rotation. Nothing for you to do.
- `Removed the files of an unfinished key rotation`: the values had not been changed. The leftovers are gone and the old key stays.

While such files exist, `secret-key.js` refuses to run with "The files of an interrupted key rotation exist. Restart the container so the start check finishes or discards it, then run this command again". With `SECRET_KEY`, a rotation that had been committed makes the start with the old key refuse ("a key rotation finished" in the table above) and keeps the files until you start with the new key.

## Putting the old state back after a rotation

This is a last resort for when a rotation or `forget` must be undone, for example when the new state is wrong. Make a copy of the database and of the data folder first.

A `rotate` or `forget` that changes values first writes `/data/backups/database/secret-key-<stamp>.json` (mode 600) with the old sealed values and the old database password. A rotation with a key file also keeps the old key as `/data/npmpro/retired-keys/<stamp>.key`. After `forget`, or a rotation with `SECRET_KEY`, you must supply the old key yourself. No command undoes the change, so do it by hand with the container stopped:

1. Put the old key back. Copy `retired-keys/<stamp>.key` over `secret.key` (mode 600) and delete `secret-key.check`, `secret.key.next`, `secret-key.check.next` and `database.json.next`. With `SECRET_KEY`, set it to the old key.
2. Write the old sealed values and the old `database.json` password back from the JSON file. In each entry of `values`, `store` is the table (or `setting:<id>`, a field in the `meta` JSON of that setting), `id` the row, `key` the column or field and `ciphertext` the value to write; `database_json_password` is the `password` of `database.json`.
3. Start the container. The check file is made again from the old key.
