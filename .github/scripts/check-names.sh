#!/usr/bin/env sh
# Fails when the old project name appears outside the places that must keep it.
# Wiki pages that need it: the NPMplus upgrade page (folder and table names), the migration page (the switch of the
# takeover wizard names both projects) and the pages that link to it (Home,
# sidebar, Troubleshooting, Upgrade-notes, CrowdSec-Log-format). The old CrowdSec hub items ZoeyVid/npmplus keep their
# name, and scripts/crowdsec-npmpro.sh switches acquisition files of the old log type.
# The converter of older develop image databases (backend/lib/database/legacy-develop*.js, their tests and fixtures) reads
# the old column names, like the migrations.
# The takeover of an older installation (backend/lib/migration/old-layout.js, the test installations) knows its folders,
# and the wizard names both projects (frontend/src/modules/Migration.js; the translations take the name as an argument).
set -u

RENAME_MIGRATION="20261023180000_rename_to_npmpro.js"

hits="$(git grep -n -i npmplus -- . \
    ':!README.md' ':!LICENSE' ':!MIT.LICENSE' \
    ':!wiki/Upgrading-from-NPMplus.md' ':!wiki/Migrating-from-Nginx-Proxy-Manager.md' ':!wiki/Home.md' ':!wiki/_Sidebar.md' \
    ':!wiki/Upgrade-notes.md' ':!wiki/Troubleshooting.md' ':!wiki/CrowdSec-Log-format.md' \
    ':!backend/migrations' \
    ':!backend/test/*migration*.test.js' \
    ':!backend/lib/database/legacy-develop*.js' \
    ':!backend/test/legacy-develop*.test.js' \
    ':!backend/test/support/legacy-develop.js' \
    ':!backend/test/fixtures/develop-structure.json' \
    ':!backend/lib/migration/old-layout.js' ':!backend/test/support/old-install.js' \
    ':!frontend/src/modules/Migration.js' \
    ':!backend/test/migrate-data-folder.test.sh' \
    ':!rootfs/usr/local/bin/migrate-data-folder.sh' \
    ':!.github/scripts/check-names.sh' ':!scripts/crowdsec-npmpro.sh' \
    | grep -v 'ZoeyVid/npmplus')"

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
