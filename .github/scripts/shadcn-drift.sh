#!/usr/bin/env sh
# Lists the shadcn components in frontend/src/components/ui that the shadcn registry moved away from, as a Markdown
# report on stdout (the Monday workflow puts it in one issue). A file without our edits is compared with the registry.
# A file with an "NPMpro:" comment always differs from it, so the registry's version is compared with the one we last
# took, stored in .github/shadcn-baseline (outside frontend/, where Tailwind would read its classes). Read only:
# `shadcn add --diff` and `--view` write nothing, and the script fails if anything under src changed. Exits 1 when no
# component could be compared.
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
# the CLI prints one line per file it compared: "├ src/components/ui/button.jsx (overwrite)" when the registry has a
# different version, "(skip)" when it matches; a component counts as compared only when its own file has such a line
verdicts() { sed -nE 's/^├ (.*) \((overwrite|skip)\)$/\1 \2/p' "$1"; }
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
    pnpm exec shadcn add "$name" --diff > "$dir/out" 2>&1
    verdicts "$dir/out" > "$dir/verdicts"
    if ! grep -q "^$file " "$dir/verdicts"; then
        # the CLI shows at most 5 files per component; ask for the component's own file when it was cut
        pnpm exec shadcn add "$name" --diff "$file" > "$dir/out" 2>&1
        verdicts "$dir/out" >> "$dir/verdicts"
    fi
    awk '{ sub(/.*\//, "", $1); print $1 }' "$dir/verdicts" >> "$dir/seen"
    if ! grep -q "^$file " "$dir/verdicts"; then
        echo "$name" >> "$dir/errors"
        continue
    fi
    compared=$((compared + 1))
    # a component's own run decides for its file: through another component the CLI can give another verdict for the
    # same file (field's run reports separator.jsx as changed, separator's own run as matching); files outside ui
    # (src/hooks/use-mobile.js) are only reached as a dependency
    awk -v own="$file" '$2 == "overwrite" && ($1 == own || $1 !~ /^src\/components\/ui\//) { print $1 }' \
        "$dir/verdicts" >> "$dir/files"
done
# a file with a baseline that no run listed was not reached (the CLI cut or changed its answer): it is not compared
for stored in "$baseline"/*; do
    [ -f "$stored" ] || continue
    base="$(basename "$stored")"
    grep -q -x -F "$base" "$dir/seen" || basename "${base%.*}" >> "$dir/errors"
done
sort -u "$dir/files" -o "$dir/files"
# an edited file is only reported when its registry version is not the one we last took
: > "$dir/rows"
while read -r path; do
    if ! edited "$path"; then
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
echo "(\`pnpm exec shadcn add <name> --diff\`), $(date -u +%Y-%m-%d)."
echo
if [ "$failed" -gt 0 ]; then
    echo "Could not compare $failed files."
fi
if [ -s "$dir/rows" ]; then
    [ "$failed" -gt 0 ] && echo
    echo "| File | Our edits |"
    echo "|---|---|"
    cat "$dir/rows"
    echo
    echo "\`pnpm exec shadcn add <name> --diff\` in \`frontend/\` shows the difference. For a file with our edits,"
    echo "\`sh ../.github/scripts/shadcn-drift.sh --take <file>\` and \`git diff ../.github/shadcn-baseline\` show what the"
    echo "registry changed: port that and keep the \`NPMpro:\` edits."
elif [ "$failed" -eq 0 ]; then
    echo "Every file matches the registry, apart from our marked edits."
fi
if [ "$failed" -gt 0 ]; then
    echo
    echo "## Not compared"
    echo
    echo "The CLI printed no verdict or no complete text for these files:"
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
