#!/usr/bin/env sh
# Fails when the old project name appears outside the places that must keep it.
# Wiki pages that need it: the NPMplus upgrade page (folder and table names) and the pages that link to it or cover
# its failed checks (Home, sidebar, Troubleshooting). CrowdSec hub names keep the old spelling: the collection
# ZoeyVid/npmplus, the bouncer crowdsec-npmplus-bouncer and the log type (`type: npmplus` in acquisition files, which
# scripts/crowdsec-npmpro.sh switches to npmpro).
# The converter of older develop image databases (backend/lib/database/legacy-develop.js, its tests and fixtures) reads
# the old column names, like the migrations.
set -u

RENAME_MIGRATION="20261023180000_rename_to_npmpro.js"

hits="$(git grep -n -i npmplus -- . \
    ':!README.md' ':!LICENSE' ':!MIT.LICENSE' \
    ':!wiki/Upgrading-from-NPMplus.md' ':!wiki/Home.md' ':!wiki/_Sidebar.md' ':!wiki/Troubleshooting.md' \
    ':!wiki/Configuration.md' ':!wiki/Upgrade-notes.md' ':!wiki/CrowdSec-Log-format.md' \
    ':!frontend/src/shell/Credits.jsx' \
    ':!backend/migrations' \
    ':!backend/test/*migration*.test.js' \
    ':!backend/lib/database/legacy-develop.js' \
    ':!backend/test/legacy-develop*.test.js' \
    ':!backend/test/support/legacy-develop.js' \
    ':!backend/test/fixtures/develop-structure.json' \
    ':!backend/test/migrate-data-folder.test.sh' \
    ':!rootfs/usr/local/bin/migrate-data-folder.sh' \
    ':!.github/scripts/check-names.sh' ':!scripts/crowdsec-npmpro.sh' \
    | grep -v -e 'ZoeyVid/npmplus' -e 'crowdsec-npmplus-bouncer' -e 'type: npmplus')"

# migrations up to the rename may keep the old names, newer ones may not
for file in $(git grep -l -i npmplus -- backend/migrations); do
    name="${file##*/}"
    latest="$(printf '%s\n%s\n' "$name" "$RENAME_MIGRATION" | sort | tail -n 1)"
    if [ "$name" != "$RENAME_MIGRATION" ] && [ "$latest" = "$name" ]; then
        hits="$hits
$file: migration newer than $RENAME_MIGRATION uses the old name"
    fi
done

hits="$(printf '%s\n' "$hits" | sed '/^$/d')"
if [ -n "$hits" ]; then
    echo "The old name npmplus is used outside the allowlist in .github/scripts/check-names.sh:"
    printf '%s\n' "$hits"
    exit 1
fi
echo "No stray npmplus names"
