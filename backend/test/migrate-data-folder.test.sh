#!/usr/bin/env sh
# shellcheck disable=SC2319 # the check lines intentionally pass the status of a test as the result
# Tests rootfs/usr/local/bin/migrate-data-folder.sh against temporary data folders.
# Run from backend/: sh test/migrate-data-folder.test.sh
set -u

SCRIPT="$(cd "$(dirname "$0")/../.." && pwd)/rootfs/usr/local/bin/migrate-data-folder.sh"
failures=0

check() {
    if [ "$2" = "0" ]; then
        echo "ok: $1"
    else
        echo "FAIL: $1"
        failures=$((failures + 1))
    fi
}

new_data() {
    dir="$(mktemp -d)"
    echo "$dir"
}

make_db() {
    node --no-warnings -e 'const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(process.argv[1]); db.exec("CREATE TABLE t (a INTEGER); INSERT INTO t VALUES (1)"); db.close();' "$1"
}

make_old() {
    mkdir -p "$1/npmplus/avatar" "$1/npmplus/backups"
    echo key > "$1/npmplus/keys-ec.json"
    echo img > "$1/npmplus/avatar/1.png"
    make_db "$1/npmplus/database.sqlite"
}

run() {
    MIGRATE_DATA_DIR="$1" sh "$SCRIPT" > "$1.log" 2>&1
    echo $?
}

backup_count() {
    find "$1" -maxdepth 1 -type d -name 'npmplus.backup-*' | wc -l | tr -d ' '
}

# only the old folder: moved, verified, backed up
d="$(new_data)"; make_old "$d"
code="$(run "$d")"
check "move exits 0" "$([ "$code" = 0 ]; echo $?)"
check "move creates npmpro with all files" "$([ -f "$d/npmpro/keys-ec.json" ] && [ -f "$d/npmpro/avatar/1.png" ] && [ -f "$d/npmpro/database.sqlite" ]; echo $?)"
check "move removes npmplus" "$([ ! -e "$d/npmplus" ]; echo $?)"
check "move leaves one backup" "$([ "$(backup_count "$d")" = 1 ]; echo $?)"
check "backup has the note" "$([ -f "$(find "$d" -maxdepth 1 -name 'npmplus.backup-*' | head -n1)/MOVED-TO-NPMPRO.txt" ]; echo $?)"
check "move leaves no tmp" "$([ ! -e "$d/npmpro.tmp" ]; echo $?)"

# both folders (for example a move interrupted after the commit): npmpro wins
d="$(new_data)"; make_old "$d"; mkdir -p "$d/npmpro"; echo mine > "$d/npmpro/marker"
code="$(run "$d")"
check "both exits 0" "$([ "$code" = 0 ]; echo $?)"
check "both keeps npmpro untouched" "$([ "$(cat "$d/npmpro/marker")" = mine ] && [ ! -e "$d/npmpro/keys-ec.json" ]; echo $?)"
check "both renames npmplus to a backup" "$([ ! -e "$d/npmplus" ] && [ "$(backup_count "$d")" = 1 ]; echo $?)"

# both folders, npmplus database newer (for example after a rollback): refuse and change nothing
d="$(new_data)"; make_old "$d"; mkdir -p "$d/npmpro"; make_db "$d/npmpro/database.sqlite"; echo mine > "$d/npmpro/marker"
touch -t 202601010000 "$d/npmpro/database.sqlite"
touch -t 202602010000 "$d/npmplus/database.sqlite"
code="$(run "$d")"
check "both, npmplus newer exits 1" "$([ "$code" = 1 ]; echo $?)"
check "both, npmplus newer changes nothing" "$([ -f "$d/npmplus/keys-ec.json" ] && [ "$(cat "$d/npmpro/marker")" = mine ] && [ "$(backup_count "$d")" = 0 ]; echo $?)"
check "both, npmplus newer explains" "$(grep -q 'looks newer' "$d.log"; echo $?)"

# both folders, npmpro database newer: npmpro wins, npmplus becomes a backup
d="$(new_data)"; make_old "$d"; mkdir -p "$d/npmpro"; make_db "$d/npmpro/database.sqlite"; echo mine > "$d/npmpro/marker"
touch -t 202602010000 "$d/npmpro/database.sqlite"
touch -t 202601010000 "$d/npmplus/database.sqlite"
code="$(run "$d")"
check "both, npmpro newer exits 0" "$([ "$code" = 0 ]; echo $?)"
check "both, npmpro newer keeps npmpro and backs up npmplus" "$([ "$(cat "$d/npmpro/marker")" = mine ] && [ ! -e "$d/npmplus" ] && [ "$(backup_count "$d")" = 1 ]; echo $?)"

# only the new folder: nothing to do
d="$(new_data)"; mkdir -p "$d/npmpro"; echo mine > "$d/npmpro/marker"
code="$(run "$d")"
check "new only exits 0 and changes nothing" "$([ "$code" = 0 ] && [ "$(cat "$d/npmpro/marker")" = mine ] && [ "$(backup_count "$d")" = 0 ]; echo $?)"

# neither folder: fresh install, nothing created
d="$(new_data)"
code="$(run "$d")"
check "fresh exits 0 and creates nothing" "$([ "$code" = 0 ] && [ -z "$(ls -A "$d")" ]; echo $?)"

# leftover tmp from an interrupted copy
d="$(new_data)"; make_old "$d"; mkdir -p "$d/npmpro.tmp"; echo half > "$d/npmpro.tmp/partial"
code="$(run "$d")"
check "leftover tmp is redone" "$([ "$code" = 0 ] && [ ! -e "$d/npmpro.tmp" ] && [ ! -e "$d/npmpro/partial" ] && [ -f "$d/npmpro/keys-ec.json" ]; echo $?)"

# corrupt database: fail, keep npmplus, leave nothing behind
d="$(new_data)"; make_old "$d"; echo "not a database" > "$d/npmplus/database.sqlite"
code="$(run "$d")"
check "corrupt db exits 1" "$([ "$code" = 1 ]; echo $?)"
check "corrupt db keeps npmplus and leaves no npmpro" "$([ -f "$d/npmplus/database.sqlite" ] && [ ! -e "$d/npmpro" ] && [ ! -e "$d/npmpro.tmp" ] && [ "$(backup_count "$d")" = 0 ]; echo $?)"

# unreadable file: the copy fails (root can read everything, so skipped as root)
if [ "$(id -u)" != 0 ]; then
    d="$(new_data)"; make_old "$d"; chmod 000 "$d/npmplus/keys-ec.json"
    code="$(run "$d")"
    check "unreadable file exits 1 and keeps npmplus" "$([ "$code" = 1 ] && [ -e "$d/npmplus/keys-ec.json" ] && [ ! -e "$d/npmpro" ]; echo $?)"
    chmod 600 "$d/npmplus/keys-ec.json"
else
    echo "skip: unreadable file (running as root)"
fi

# data owned by another user (taken over from another proxy manager), run as root with only the capabilities of
# compose.yaml (no DAC_OVERRIDE, no FOWNER): needs root or passwordless sudo, and setpriv to drop the capabilities
caps="-all,+chown,+setuid,+setgid,+net_bind_service"
if [ "$(id -u)" = 0 ]; then
    asroot=""
elif command -v sudo > /dev/null 2>&1 && sudo -n true 2> /dev/null; then
    asroot="sudo -n env PATH=$PATH"
else
    asroot="none"
fi
if [ "$asroot" = "none" ] || ! command -v setpriv > /dev/null 2>&1; then
    echo "skip: data owned by another user (needs root or passwordless sudo, and setpriv)"
else
    # root without DAC_OVERRIDE cannot open the script inside a closed home folder (the CI checkout), so it runs a copy
    limited_dir="$(mktemp -d)"
    cp "$SCRIPT" "$limited_dir/migrate-data-folder.sh"
    chmod 755 "$limited_dir" "$limited_dir/migrate-data-folder.sh"
    # the image runs GNU chown; the uutils chown (Ubuntu 26.04, the CI runner) exits 0 without taking over a closed
    # folder, so the script gets GNU chown when the host has it, else the closed case is skipped
    mkdir -m 755 "$limited_dir/bin"
    modes="755 700"
    if chown --version 2> /dev/null | grep -q uutils; then
        if [ -x /usr/bin/gnuchown ]; then
            ln -s /usr/bin/gnuchown "$limited_dir/bin/chown"
        else
            modes="755"
            echo "skip: foreign owner (700) (the uutils chown cannot take over a closed folder, and GNU chown is missing)"
        fi
    fi
    run_limited() {
        # shellcheck disable=SC2086 # $asroot is a command prefix; sudo drops the environment, so env sets the folder
        $asroot env "MIGRATE_DATA_DIR=$1" "PATH=$limited_dir/bin:$PATH" setpriv --bounding-set "$caps" \
            sh "$limited_dir/migrate-data-folder.sh" > "$1.log" 2>&1
        echo $?
    }
    # a failed case prints what the script said, the cause is otherwise invisible in CI
    show_log_on_failure() {
        if [ "$failures" != "$1" ]; then
            echo "--- output of the script for $2:"
            cat "$2.log"
        fi
        rm -f "$2.log"
    }
    owner=4242 # not the user of the test run
    want="$($asroot id -u)"
    # the layout of a folder taken over from another proxy manager: the data folder and everything in it belongs to
    # another user; a closed one (700) hides the old folder from root without DAC_OVERRIDE until it is taken over
    for mode in $modes; do
        d="$(new_data)"; make_old "$d"; chmod -R go+rX "$d"; chmod "$mode" "$d"
        $asroot chown -R "$owner:$owner" "$d"
        before="$failures"
        code="$(run_limited "$d")"
        check "foreign owner ($mode) exits 0 without DAC_OVERRIDE" "$([ "$code" = 0 ]; echo $?)"
        check "foreign owner ($mode): files are copied" "$($asroot sh -c "[ -f '$d/npmpro/keys-ec.json' ] && [ -f '$d/npmpro/avatar/1.png' ] && [ -f '$d/npmpro/database.sqlite' ]"; echo $?)"
        check "foreign owner ($mode): the copy belongs to the user the script ran as" "$([ "$($asroot stat -c %u "$d/npmpro/keys-ec.json")" = "$want" ] && [ "$($asroot stat -c %u "$d/npmpro/avatar")" = "$want" ]; echo $?)"
        check "foreign owner ($mode): the unwritable note is a warning" "$(grep -q 'could not write the note' "$d.log"; echo $?)"
        show_log_on_failure "$before" "$d"
        $asroot rm -rf "$d"
    done

    # a file only its owner may read: the copy fails and the message names the cause
    d="$(new_data)"; make_old "$d"; chmod 600 "$d/npmplus/keys-ec.json"; chmod 755 "$d"
    $asroot chown -R "$owner:$owner" "$d"
    before="$failures"
    code="$(run_limited "$d")"
    check "unreadable foreign file exits 1" "$([ "$code" = 1 ]; echo $?)"
    check "unreadable foreign file keeps npmplus" "$($asroot sh -c "[ -f '$d/npmplus/keys-ec.json' ] && [ ! -e '$d/npmpro' ]"; echo $?)"
    check "unreadable foreign file names the owner and the capabilities" "$(grep -q 'belong to another user' "$d.log" && grep -q DAC_OVERRIDE "$d.log"; echo $?)"
    show_log_on_failure "$before" "$d"
    $asroot rm -rf "$d"
    rm -rf "$limited_dir"
fi

if [ "$failures" != 0 ]; then
    echo "$failures check(s) failed"
    exit 1
fi
echo "all checks passed"
