#!/usr/bin/env sh
# Lists the shadcn components in frontend/src/components/ui that the shadcn registry moved away from, as a Markdown
# report on stdout (the Monday workflow puts it in one issue). A file without our edits is compared with the registry.
# A file with an "NPMpro:" comment always differs from it, so the registry's version is compared with the one we last
# took, stored in .github/shadcn-baseline (outside frontend/, where Tailwind would read its classes). A file that a
# component brings and we do not have is listed too. Read only: `shadcn add --dry-run` and `--view` write nothing, and
# the script fails if anything under src changed. Exits 1 when no component could be compared.
# Usage (from frontend/, after pnpm install, with no uncommitted change under src): sh ../.github/scripts/shadcn-drift.sh
# After taking an upstream change into an edited file: sh ../.github/scripts/shadcn-drift.sh --take <file>...
# stores the registry's version of those files (src/components/ui/sheet.jsx) as the new baseline.
set -u
baseline="$(dirname "$0")/../shadcn-baseline"
version="$(node -p 'require("./package.json").devDependencies.shadcn')"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
: > "$dir/files"
: > "$dir/errors"
: > "$dir/seen"
compared=0
# listed <name>: prints "<file> <verdict>" for every file the component brings: create (we do not have it), overwrite
# (the registry has a different version) or skip (the same). `--dry-run` lists them all, `--diff` stops after five:
#   ├ Files (2) ~1 overwrite, =1 skip
#   │ ~ src/hooks/use-mobile.js       overwrite
#   │ = src/components/ui/badge.jsx   skip (identical)
# Fails on a line it cannot read or another number of files than announced: the answer was cut or its format changed
listed() {
    pnpm exec shadcn add "$1" --dry-run 2>&1 | awk '
        $1 == "├" { if (files = ($2 == "Files")) announced = substr($3, 2) + 0; next }
        $0 == "│" { files = 0 }
        !files { next }
        { count++ }
        $4 $5 ~ /^(create|overwrite|skip\(identical\))$/ { print $3, $4; next }
        { unreadable = 1 }
        END { exit unreadable || count != announced }'
}
# registry_copy <file> <target>: writes the registry's version of a file, as `add --overwrite` would. The CLI frames the
# text and names its number of lines, one more than the file has; another count means the output was cut or changed
registry_copy() {
    name="$(basename "${1%.*}")"
    pnpm exec shadcn add "$name" --view "$1" > "$dir/view" 2>&1
    lines="$(awk -v own="$1" '$1 == "├" && $2 == own && $NF == "lines" { print $(NF - 1) }' "$dir/view")"
    sed -n 's/^│ │ \{0,1\}//p' "$dir/view" > "$dir/framed"
    [ -n "$lines" ] && [ "$(grep -c '' "$dir/framed")" -eq "$lines" ] || return 1
    sed '$d' "$dir/framed" > "$2"
}
edited() { grep -q 'NPMpro:' "$1" 2> /dev/null; }

if [ "${1:-}" = --take ]; then
    shift
    if [ $# -eq 0 ]; then
        echo "Name the files: --take src/components/ui/sheet.jsx" >&2
        exit 1
    fi
    for file in "$@"; do
        if ! edited "$file"; then
            echo "$file has no NPMpro: comment (or does not exist), so it needs no baseline." >&2
            exit 1
        fi
        if ! registry_copy "$file" "$dir/copy"; then
            echo "The shadcn CLI did not print the registry's version of $file." >&2
            exit 1
        fi
        mkdir -p "$baseline"
        cp "$dir/copy" "$baseline/$(basename "$file")"
        echo "Stored the registry's version of $file."
    done
    exit 0
fi

for file in src/components/ui/*.jsx; do
    name="$(basename "$file" .jsx)"
    if ! listed "$name" > "$dir/list" || ! grep -q "^$file " "$dir/list"; then
        echo "$name" >> "$dir/errors"
        continue
    fi
    compared=$((compared + 1))
    awk '{ sub(/.*\//, "", $1); print $1 }' "$dir/list" >> "$dir/seen"
    # a component's own run decides for its file: through another component the CLI can give another verdict for the
    # same file (field's run reports separator.jsx as changed, separator's own run as matching); files outside ui
    # (src/hooks/use-mobile.js) and files we do not have are only reached as a dependency
    awk -v own="$file" -v name="$name" \
        '$2 == "create" || ($2 == "overwrite" && ($1 == own || $1 !~ /^src\/components\/ui\//)) { print $0, name }' \
        "$dir/list" >> "$dir/files"
done
# a file with a baseline that no run listed was not reached (the CLI cut or changed its answer): it is not compared
for stored in "$baseline"/*; do
    [ -f "$stored" ] || continue
    base="$(basename "$stored")"
    grep -q -x -F "$base" "$dir/seen" || basename "${base%.*}" >> "$dir/errors"
done
# one row per file, also when several components bring it
sort -u -k1,1 "$dir/files" -o "$dir/files"
# an edited file is only reported when its registry version is not the one we last took
: > "$dir/rows"
while read -r path verdict from; do
    if [ "$verdict" = create ]; then
        echo "| \`$path\` | none, we do not have it: \`$from\` brings it |" >> "$dir/rows"
    elif ! edited "$path"; then
        echo "| \`$path\` | none: \`add --overwrite\` |" >> "$dir/rows"
    elif [ ! -f "$baseline/$(basename "$path")" ]; then
        echo "| \`$path\` | yes, but no baseline: compare by hand, then \`--take\` |" >> "$dir/rows"
    elif ! registry_copy "$path" "$dir/copy" < /dev/null; then
        basename "${path%.*}" >> "$dir/errors"
    elif ! cmp -s "$dir/copy" "$baseline/$(basename "$path")"; then
        echo "| \`$path\` | yes: port the upstream change by hand |" >> "$dir/rows"
    fi
done < "$dir/files"
sort -u "$dir/errors" -o "$dir/errors"
failed="$(grep -c . "$dir/errors")"

echo "Components in \`frontend/src/components/ui\` compared with the shadcn registry, by the \`shadcn\` CLI $version"
echo "(\`pnpm exec shadcn add <name> --dry-run\`), $(date -u +%Y-%m-%d)."
echo
if [ "$failed" -eq 1 ]; then
    echo "Could not compare 1 file."
elif [ "$failed" -gt 1 ]; then
    echo "Could not compare $failed files."
fi
if [ -s "$dir/rows" ]; then
    [ "$failed" -gt 0 ] && echo
    echo "| File | Our edits |"
    echo "|---|---|"
    cat "$dir/rows"
    echo
    echo "\`pnpm exec shadcn add <name> --diff <file>\` in \`frontend/\` shows the difference. For a file with our edits,"
    echo "\`sh ../.github/scripts/shadcn-drift.sh --take <file>\` and \`git diff ../.github/shadcn-baseline\` show what the"
    echo "registry changed: port that and keep the \`NPMpro:\` edits."
elif [ "$failed" -eq 0 ]; then
    echo "Every file matches the registry, apart from our marked edits."
fi
if [ "$failed" -gt 0 ]; then
    echo
    echo "## Not compared"
    echo
    echo "The CLI printed no complete list of files or no complete text for these files:"
    echo
    sed 's/^/- /' "$dir/errors"
fi

changed="$(git status --porcelain -- src)"
if [ -n "$changed" ]; then
    echo >&2
    echo "The shadcn CLI changed files under frontend/src:" >&2
    echo "$changed" >&2
    exit 1
fi
if [ "$compared" -eq 0 ]; then
    echo "No component could be compared." >&2
    exit 1
fi
