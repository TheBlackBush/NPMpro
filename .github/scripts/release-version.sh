#!/usr/bin/env sh
# Checks a release tag against .version and prints the version, the image tags and whether it is the latest release,
# for GITHUB_OUTPUT. Versions are CalVer YYYY.M.PATCH (the year, the month without a leading zero, a patch counter
# from 0). YYYY.M and latest move only when the version is the highest release of that month (latest: of all).
# Usage: release-version.sh <version file> <tag> [file with the existing tags, one per line]
version="$(tr -d '[:space:]' < "$1")"
tag="$2"
existing="${3:-/dev/null}"
if ! echo "$version" | grep -Eq '^20[0-9]{2}\.([1-9]|1[0-2])\.(0|[1-9][0-9]*)$'; then
    echo "::error::.version must be YYYY.M.PATCH (for example 2026.12.0), got '$version'" >&2
    exit 1
fi
if [ "$tag" != "v$version" ]; then
    echo "::error::tag $tag does not match .version ($version)" >&2
    exit 1
fi
if [ ! -r "$existing" ]; then
    echo "::error::cannot read the list of existing tags: $existing" >&2
    exit 1
fi
month="${version%.*}"

# the release versions already tagged (vX.Y.Z only, this one left out) plus this one, highest last
versions="$( { grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' "$existing" | sed 's/^v//' | grep -vxF "$version"; echo "$version"; } \
    | sort -t. -k1,1n -k2,2n -k3,3n)"
highest_of() {
    printf '%s\n' "$versions" | grep -E "^$1" | tail -n 1
}

tags="$version"
[ "$(highest_of "$(echo "$month" | sed 's/\./\\./g')\\.")" = "$version" ] && tags="$tags $month"
latest=false
if [ "$(highest_of '')" = "$version" ]; then
    tags="$tags latest"
    latest=true
fi
echo "version=$version"
echo "tags=$tags"
echo "latest=$latest"
