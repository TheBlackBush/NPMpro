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
    cat > "$backup/MOVED-TO-NPMPRO.txt" << EOT
NPMpro moved its data to $NEW on $(date).
This folder is the data as it was before the upgrade. NPMpro does not use it.

To go back to the previous image: stop the container, move $NEW away,
rename this folder back to $OLD and start the previous image.
With MySQL/MariaDB or Postgres, also restore the database dump you made before upgrading.

You can delete this folder once the upgrade works for you.
EOT
    echo "The old data folder is kept as $backup"
}

IMAGE_NAME='^[0-9]+\.(png|jpg|gif|webp)$'

# Uploaded avatars and cached gravatars of the develop image lie in the app folder; NPMpro serves them from
# /data/public. Each image moves once (an existing file there wins), the backup folder keeps the originals.
move_images() {
    for kind in avatar gravatar; do
        src="$NEW/$kind"
        dst="$DATA/public/$kind"
        # root runs this: never follow a link planted in the data folder
        if [ -L "$NEW" ] || [ ! -d "$src" ] || [ -L "$src" ]; then
            continue
        fi
        if [ -L "$DATA/public" ] || [ -L "$dst" ]; then
            echo "$dst is a symbolic link, the images in $src were not moved."
            continue
        fi
        mkdir -p "$dst"
        moved=0
        for file in "$src"/*; do
            name="${file##*/}"
            if [ ! -f "$file" ] || [ -L "$file" ] || ! printf '%s\n' "$name" | grep -Eq "$IMAGE_NAME"; then
                continue
            fi
            if [ ! -e "$dst/$name" ] && [ ! -L "$dst/$name" ]; then
                if ! cp -p "$file" "$dst/$name" || ! cmp -s "$file" "$dst/$name"; then
                    echo "Could not copy $file to $dst, it stays where it is."
                    rm -f "$dst/$name"
                    continue
                fi
                moved=$((moved + 1))
            fi
            # the source goes only when the destination holds a regular file (an existing one wins)
            if [ -f "$dst/$name" ] && [ ! -L "$dst/$name" ]; then
                rm -f "$file"
            else
                echo "$dst/$name is not a regular file, $file stays where it is."
            fi
        done
        rmdir "$src" 2> /dev/null || true
        if [ "$moved" -gt 0 ]; then
            echo "Moved $moved $kind image(s) from $src to $dst"
        fi
    done
}

rm -rf "$TMP"

# the kept old folder still holds what it held then: plaintext DNS credentials and the old signing key
for kept in "$OLD".backup-*; do
    [ -d "$kept" ] && echo "Note: $kept is the data folder from before the upgrade and holds its secrets in plaintext (DNS credentials, signing key). Delete it once NPMpro works for you."
done

if [ ! -d "$OLD" ] && [ ! -L "$OLD" ]; then
    move_images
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
    move_images
    exit 0
fi

need="$(du -sk "$OLD" | cut -f1)"
avail="$(df -Pk "$DATA" | awk 'NR == 2 {print $4}')"
if [ $((avail * 10)) -lt $((need * 11)) ]; then
    fail "not enough free space (${need} KiB plus 10% needed, ${avail} KiB free)"
fi

echo "Moving $OLD to $NEW..."
cp -a "$OLD" "$TMP" || fail "copy failed"
diff -r "$OLD" "$TMP" > /dev/null || fail "the copy differs from the original"

if [ -f "$TMP/database.sqlite" ]; then
    result="$(node --no-warnings -e 'const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(process.argv[1]); console.log(db.prepare("PRAGMA integrity_check").get().integrity_check); db.close();' "$TMP/database.sqlite" 2>&1)"
    [ "$result" = "ok" ] || fail "database integrity check of the copy failed: $result"
fi

mv "$TMP" "$NEW" || fail "could not rename $TMP to $NEW"
echo "Moved $OLD to $NEW"
keep_old
move_images
