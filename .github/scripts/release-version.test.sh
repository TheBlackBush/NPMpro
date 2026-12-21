#!/usr/bin/env sh
# Tests release-version.sh. Run from the repository root.
script=.github/scripts/release-version.sh
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
failed=0

# pass <.version> <tag> <existing tags, space separated> <expected output>
pass() {
    printf '%s\n' "$1" > "$dir/v"
    echo "$3" | tr ' ' '\n' > "$dir/tags"
    out="$(sh "$script" "$dir/v" "$2" "$dir/tags")" || { echo "FAIL: '$1' with $2 was refused"; failed=1; return; }
    [ "$out" = "$4" ] || { echo "FAIL: '$1' with $2 and tags '$3' gave: $out"; failed=1; }
}

# refuse <.version> <tag> [existing tags file]
refuse() {
    printf '%s\n' "$1" > "$dir/v"
    if sh "$script" "$dir/v" "$2" ${3:+"$3"} > /dev/null 2>&1; then
        echo "FAIL: '$1' with $2 was accepted"
        failed=1
    fi
}

# the first release
pass 2026.12.0 v2026.12.0 "" "version=2026.12.0
tags=2026.12.0 2026.12 latest
latest=true"
# no tag list given: the same as no earlier release
printf '2027.1.3\n' > "$dir/v"
out="$(sh "$script" "$dir/v" v2027.1.3)" || { echo "FAIL: no tag list was refused"; failed=1; }
[ "$out" = "version=2027.1.3
tags=2027.1.3 2027.1 latest
latest=true" ] || { echo "FAIL: no tag list gave: $out"; failed=1; }
# a newer patch of the newest month moves everything
pass 2027.2.1 v2027.2.1 "v2026.12.0 v2027.2.0 v2027.2.1" "version=2027.2.1
tags=2027.2.1 2027.2 latest
latest=true"
# a patch of an older month: only YYYY.M.PATCH and YYYY.M
pass 2027.1.5 v2027.1.5 "v2026.12.0 v2027.1.4 v2027.2.0" "version=2027.1.5
tags=2027.1.5 2027.1
latest=false"
# an older patch inside a month that already has a newer one: only YYYY.M.PATCH
pass 2027.2.0 v2027.2.0 "v2027.2.1" "version=2027.2.0
tags=2027.2.0
latest=false"
# numeric order, not text order: 2027.10 is above 2027.9, and a new year above December
pass 2027.10.0 v2027.10.0 "v2027.9.0 v2027.9.9" "version=2027.10.0
tags=2027.10.0 2027.10 latest
latest=true"
pass 2028.1.0 v2028.1.0 "v2027.12.4" "version=2028.1.0
tags=2028.1.0 2028.1 latest
latest=true"
# the month 2027.1 is not the month 2027.10 or 2027.11
pass 2027.1.0 v2027.1.0 "v2027.10.0 v2027.11.2" "version=2027.1.0
tags=2027.1.0 2027.1
latest=false"
# other tags (not vX.Y.Z) are ignored
pass 2027.3.0 v2027.3.0 "v2027.4.0-rc.1 nightly v1.0.0" "version=2027.3.0
tags=2027.3.0 2027.3 latest
latest=true"
refuse 2026.12.0 v2026.12.1
refuse 2026.12.0 2026.12.0
refuse 2026.12 v2026.12
refuse 2026.12.0-rc1 v2026.12.0-rc1
refuse 2026.12.0 v2026.12.0-rc1
refuse 2026.01.0 v2026.01.0
refuse 2026.13.0 v2026.13.0
refuse 2026.0.0 v2026.0.0
refuse 2026.12.01 v2026.12.01
refuse 1.0.0 v1.0.0
refuse 26.12.0 v26.12.0
refuse "" v2026.12.0
refuse 2026.12.0 v2026.12.0 "$dir/missing"

[ "$failed" = 0 ] && echo "release-version: all passed"
exit "$failed"
