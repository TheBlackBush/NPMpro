#!/usr/bin/env sh
# Moves the data folder of NPMplus installs (/data/npmplus) to /data/npmpro once.
# The old folder is kept as /data/npmplus.backup-<date>, so the previous image can still be started.
set -u

DATA="${MIGRATE_DATA_DIR:-/data}"
OLD="$DATA/npmplus"
NEW="$DATA/npmpro"
TMP="$DATA/npmpro.tmp"

fail() {
    echo "Moving $OLD to $NEW failed: $1"
    if [ "$(stat -c %u "$OLD")" != "0" ] || find "$OLD" ! -user 0 -print -quit 2> /dev/null | grep -q .; then
        echo "The files belong to another user: set PUID and PGID to that user and add the FOWNER and DAC_OVERRIDE capabilities (cap_add in compose.yaml), see the migration page of the wiki."
    fi
    echo "$OLD was not changed. Fix the cause and restart the container, or start the previous image."
    rm -rf "$TMP"
    exit 1
}

backup_name() {
    name="$OLD.backup-$(date +%Y%m%d-%H%M)"
    n=1
    while [ -e "$name" ]; do
        name="$OLD.backup-$(date +%Y%m%d-%H%M)-$n"
        n=$((n + 1))
    done
    echo "$name"
}

keep_old() {
    backup="$(backup_name)"
    if ! mv "$OLD" "$backup"; then
        echo "Warning: could not rename $OLD to $backup, NPMpro uses $NEW anyway."
        return
    fi
    # a link planted there would be followed by root (no other process runs yet, so removing it first is enough)
    rm -rf "$backup/MOVED-TO-NPMPRO.txt"
    # the renamed folder can still belong to another user, then root has no write access to it
    if ! cat 2> /dev/null > "$backup/MOVED-TO-NPMPRO.txt" << EOT; then
NPMpro moved its data to $NEW on $(date).
This folder is the data as it was before the upgrade. NPMpro does not use it.

To go back to the previous image: stop the container, move $NEW away,
rename this folder back to $OLD and start the previous image.
With MySQL/MariaDB or Postgres, also restore the database dump you made before upgrading.

You can delete this folder once the upgrade works for you.
EOT
        echo "Warning: could not write the note into $backup, it belongs to another user."
    fi
    echo "The old data folder is kept as $backup"
}

# a data folder owned by another user is taken over first: root without DAC_OVERRIDE can neither see into a closed
# one (the old folder would look missing) nor write in it
[ "$(id -u)" = "0" ] && chown -h 0:0 "$DATA" 2> /dev/null
if [ -d "$DATA" ] && ! ls -A "$DATA" > /dev/null 2>&1; then
    echo "$DATA can not be read: it belongs to user $(stat -c %u "$DATA") and the container could not take it over."
    echo "Set PUID and PGID to that user and add the FOWNER and DAC_OVERRIDE capabilities (cap_add in compose.yaml), or run chown root:root on the data folder on the host. See the migration page of the wiki."
    exit 1
fi

rm -rf "$TMP"

# the kept old folder still holds what it held then: plaintext DNS credentials and the old signing key
for kept in "$OLD".backup-*; do
    [ -d "$kept" ] && echo "Note: $kept is the data folder from before the upgrade and holds its secrets in plaintext (DNS credentials, signing key). Delete it once NPMpro works for you."
done

if [ ! -d "$OLD" ] && [ ! -L "$OLD" ]; then
    exit 0
fi
# root runs this: never follow a link planted in the data folder
if [ -L "$OLD" ] || [ -L "$NEW" ]; then
    echo "$OLD or $NEW is a symbolic link, not a folder. Replace it with the real folder and restart the container."
    exit 1
fi

if [ -d "$NEW" ]; then
    if [ -f "$OLD/database.sqlite" ] && [ -f "$NEW/database.sqlite" ] && [ "$OLD/database.sqlite" -nt "$NEW/database.sqlite" ]; then
        echo "Both $OLD and $NEW exist, and $OLD looks newer (its database.sqlite was changed last)."
        echo "Nothing was changed. Move the folder you do not want out of /data (or rename it), then restart the container."
        exit 1
    fi
    echo "Both $OLD and $NEW exist, using $NEW."
    keep_old
    exit 0
fi

need="$(du -sk "$OLD" | cut -f1)"
avail="$(df -Pk "$DATA" | awk 'NR == 2 {print $4}')"
if [ $((avail * 10)) -lt $((need * 11)) ]; then
    fail "not enough free space (${need} KiB plus 10% needed, ${avail} KiB free)"
fi

echo "Moving $OLD to $NEW..."
cp -a --no-preserve=ownership "$OLD" "$TMP" || fail "copy failed"
diff -r "$OLD" "$TMP" > /dev/null || fail "the copy differs from the original"

if [ -f "$TMP/database.sqlite" ]; then
    result="$(node --no-warnings -e 'const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(process.argv[1]); console.log(db.prepare("PRAGMA integrity_check").get().integrity_check); db.close();' "$TMP/database.sqlite" 2>&1)"
    [ "$result" = "ok" ] || fail "database integrity check of the copy failed: $result"
fi

mv "$TMP" "$NEW" || fail "could not rename $TMP to $NEW"
echo "Moved $OLD to $NEW"
keep_old
