# Troubleshooting: Instance key

Part of [Troubleshooting](Troubleshooting).

## The instance key is refused

NPMpro checks at every start that the instance key opens the saved secrets (see [The start check](Instance-key#the-start-check)). When it does not, the backend does not start and `docker logs npmpro` shows one of these:

- `The instance key (<source>) cannot open the saved secrets. Put back the right key, or run secret-key.js forget to clear the secrets this key cannot open`, where `<source>` is `SECRET_KEY` or the path of the key file.
- `The instance key file <path> is missing and saved secrets exist. Put back the key file, or run secret-key.js forget to clear the saved secrets`.
- `The instance key file <path> is missing. No saved secret needs it, but the check file <path> shows a key was in use: put back the key file, or run secret-key.js forget to make a new key`: nothing is lost. `docker exec npmpro secret-key.js forget` makes a new key file and check file (it says so) and the next start passes.
- `The instance key (SECRET_KEY) cannot open the saved secrets: a key rotation finished. Set the SECRET_KEY variable to the new key and recreate the container`: you rotated a `SECRET_KEY` key and still start with the old one. Set the new key and recreate the container, nothing else is needed.
- `Both /data/npmpro/secret.key and /data/npmpro/dns-credentials.key exist and hold different keys. Keep the right one and remove the other`: a copy of an old data folder next to a newer one. Remove the file you do not want.
- `The SECRET_KEY variable (or the file SECRET_KEY_FILE names) must be standard base64 of exactly 32 bytes (openssl rand -base64 32)`: fix the value.

For the first three there are two ways out. `docker exec` works while the start is refused, so `docker exec npmpro secret-key.js status` shows where the key comes from and what it opens.

1. **Put back the right key.** Restore `/data/npmpro/secret.key` (or the file `NPMPRO_SECRET_KEY_FILE` names) from your backup of the data folder, or set the right `SECRET_KEY`, and restart the container. After a rotation the old key file is in `/data/npmpro/retired-keys/` as long as its `secret-key-<stamp>.json` backup or an instance backup made with it is kept. Nothing is lost.
2. **Forget the secrets the key cannot open**, for a key that is gone for good:

   ```bash
   docker exec -it npmpro secret-key.js forget
   ```

   It stops the backend, lists how many values of each kind it will clear, and asks you to type `forget` (`--yes` skips the question). It first writes `/data/backups/database/secret-key-<stamp>.json` with the values as they were, then clears every saved secret the key cannot open to the state a restore without secrets leaves: a saved secret is "not set", webhooks and Dynamic DNS records that need it are off, backup schedules with a stored passphrase are paused, saved two-factor secrets are removed (their users are listed in the audit log entry) and an ACME EAB pair is cleared. Values the key does open stay. It then writes the check file (and, when the key file was missing, a new key file) and starts the backend. Enter the cleared secrets again in the web UI. `forget` refuses when the password in `database.json` cannot be opened, because it cannot make a new database password: put back the right key, or rename `database.json` to go back to SQLite (see above) and run `forget` after that. With nothing to clear it asks nothing and writes no backup: with a key it writes the check file; with the key file missing it makes a new key file and check file when a check file was there (with none, the next start makes both). It then starts the backend.

## An interrupted key rotation

A rotation (`secret-key.js rotate`, see [Instance key](Instance-key#rotating-the-key)) that is killed or loses power leaves the files `secret.key.next`, `secret-key.check.next` and `database.json.next` next to the key file. The next start settles it, and the log says which:

- `Finished an interrupted key rotation`: the values had been changed, the rest of the rotation was done now. Nothing for you to do.
- `Removed the files of an unfinished key rotation`: the values had not been changed, the leftovers are gone and the old key stays.

The command refuses to run while such files exist: "The files of an interrupted key rotation exist. Restart the container so the start check finishes or discards it, then run this command again". With `SECRET_KEY`, a rotation that had been committed makes the start with the old key refuse ("a key rotation finished", above) and keeps the files until you start with the new key.

## Putting the old state back after a rotation

Use this only when a rotation or `forget` must be undone, for example when the new state is wrong. A `rotate` or `forget` that changes values writes `/data/backups/database/secret-key-<stamp>.json` (mode 600) first (one that is refused or has nothing to clear writes none). It is JSON with `key_id` (the id of the key that opened the values), `values` (each with `store`, `id`, `key` and the `ciphertext` as it was stored: `store` is a table name, or `setting:<id>` for a field of the setting with that id) and `database_json_password`. Only a rotation with a key file also keeps the old key as `/data/npmpro/retired-keys/<stamp>.key`, for as long as that JSON file is there (once it is deleted and no instance backup needs the key, NPMpro removes the key); after `forget`, or a rotation with `SECRET_KEY`, the old key is the one you must supply yourself. There is no command for the way back, it is done by hand with the container stopped:

1. Copy `retired-keys/<stamp>.key` over `secret.key` (mode 600; a key file rotation only) and delete `secret-key.check`, `secret.key.next`, `secret-key.check.next` and `database.json.next`. With `SECRET_KEY`, set it to the old key.
2. Write each `ciphertext` back into its row with SQL: the column named by `key` of the table `store`, in the row `id`; for `setting:<id>` the field `key` inside the `meta` JSON of the setting `id`. Write `database_json_password` back as the `password` of `database.json`.
3. Start the container. The check file is made again from the old key.

Make a copy of the database and of the data folder first.
