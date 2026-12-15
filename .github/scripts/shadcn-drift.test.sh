#!/usr/bin/env sh
# Tests shadcn-drift.sh in a small project with a stand-in for the shadcn CLI that answers from a folder. Run from the
# repository root.
script="$PWD/.github/scripts/shadcn-drift.sh"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
failed=0

mkdir "$dir/bin"
# answers `pnpm exec shadcn add <name> --diff [file]` and `--view <file>` the way the CLI does: one line per file with
# the verdict, the text in a frame. $REGISTRY holds the registry's files; sidebar also brings the hook use-mobile
cat > "$dir/bin/pnpm" << 'CLI'
#!/usr/bin/env sh
name="$4"
mode="$5"
[ "$name" = "${BROKEN:-}" ] && { echo "Something went wrong."; exit 1; }
own="src/components/ui/$name.jsx"
[ "$name" = use-mobile ] && own=src/hooks/use-mobile.js
files="$own"
[ "$name" = sidebar ] && files="$own src/hooks/use-mobile.js"
[ -n "${6:-}" ] && files="$6"
echo "┌ shadcn add $name (dry run)"
for file in $files; do
    copy="$REGISTRY/$(basename "$file")"
    verdict=overwrite
    cmp -s "$file" "$copy" && verdict=skip
    if [ "$mode" = --view ]; then
        echo "├ $file ($verdict) $(($(grep -c '' "$copy") + 1)) lines"
        echo "│ ┌────"
        if [ "$name" = "${CUT:-}" ]; then head -n 1 "$copy"; else cat "$copy"; echo; fi | sed 's/^/│ │ /'
        echo "│ └────"
    else
        echo "├ $file ($verdict)"
    fi
done
echo "└ Run without --dry-run to apply."
CLI
chmod +x "$dir/bin/pnpm"
PATH="$dir/bin:$PATH"
REGISTRY="$dir/registry"
export PATH REGISTRY

# a project whose badge is as generated and whose sheet, sidebar and use-mobile have our edits, with their baselines
fresh() {
    rm -rf "$dir/r" "$REGISTRY"
    mkdir -p "$dir/r/.github/scripts" "$dir/r/.github/shadcn-baseline" "$dir/r/frontend/src/components/ui" \
        "$dir/r/frontend/src/hooks" "$REGISTRY"
    cp "$script" "$dir/r/.github/scripts/"
    cd "$dir/r/frontend" || exit 1
    echo '{ "devDependencies": { "shadcn": "1.0.0" } }' > package.json
    for name in badge.jsx sheet.jsx sidebar.jsx use-mobile.js; do
        printf 'one\n\n  two of %s\n' "$name" > "$REGISTRY/$name"
        target=src/components/ui
        [ "$name" = use-mobile.js ] && target=src/hooks
        cp "$REGISTRY/$name" "$target/$name"
        [ "$name" = badge.jsx ] && continue
        cp "$REGISTRY/$name" ../.github/shadcn-baseline/
        echo '// NPMpro: ours' >> "$target/$name"
    done
    git init -q .. && git add .. && git -c user.name=test -c user.email=test@example.com commit -q -m test
}

fail() {
    echo "FAIL: $1:"
    cat "$dir/out"
    failed=1
}
# check <what> <exit status> <text the report must have> [text it must not have]; the changes are committed first, as
# the script wants a clean src
check() {
    git add .. && git -c user.name=test -c user.email=test@example.com commit -q --allow-empty -m change
    status=0
    sh ../.github/scripts/shadcn-drift.sh > "$dir/out" 2>&1 || status=$?
    if [ "$status" -ne "$2" ]; then fail "$1: exit status $status"; return; fi
    grep -F -q -- "$3" "$dir/out" || fail "$1: the report lacks \"$3\""
    if [ -n "${4:-}" ] && grep -F -q -- "$4" "$dir/out"; then fail "$1: the report has \"$4\""; fi
}

fresh
check "our edits alone are no drift" 0 "Every file matches the registry" "| File |"

fresh
echo three >> "$REGISTRY/sheet.jsx"
check "an edited part whose registry version moved" 0 \
    "| \`src/components/ui/sheet.jsx\` | yes: port the upstream change by hand |" "sidebar.jsx"

fresh
echo three >> "$REGISTRY/use-mobile.js"
check "an edited file outside ui whose registry version moved" 0 \
    "| \`src/hooks/use-mobile.js\` | yes: port the upstream change by hand |" "sidebar.jsx"

fresh
echo local >> src/components/ui/badge.jsx
check "a local change without a mark" 0 "| \`src/components/ui/badge.jsx\` | none: \`add --overwrite\` |" "sheet.jsx"

fresh
rm ../.github/shadcn-baseline/sheet.jsx
check "an edited part without a baseline" 0 "| \`src/components/ui/sheet.jsx\` | yes, but no baseline" "sidebar.jsx"

fresh
echo three >> "$REGISTRY/sheet.jsx"
sh ../.github/scripts/shadcn-drift.sh --take src/components/ui/sheet.jsx > "$dir/out" 2>&1 || fail "--take"
cmp -s "$REGISTRY/sheet.jsx" ../.github/shadcn-baseline/sheet.jsx || fail "--take stored another text"
check "after --take" 0 "Every file matches the registry" "| File |"

fresh
if sh ../.github/scripts/shadcn-drift.sh --take src/components/ui/badge.jsx > "$dir/out" 2>&1; then
    fail "--take accepted a file without our edits"
fi

fresh
CUT=sheet
export CUT
check "a cut answer of the CLI" 0 "- sheet" "Every file matches"
if sh ../.github/scripts/shadcn-drift.sh --take src/components/ui/sheet.jsx > "$dir/out" 2>&1; then
    fail "--take accepted a cut answer"
fi
[ -z "$(git status --porcelain ../.github)" ] || fail "--take changed the baseline after a cut answer"
unset CUT

fresh
BROKEN=badge
export BROKEN
check "a part the CLI cannot compare" 0 "- badge" "Every file matches"
unset BROKEN

[ "$failed" = 0 ] && echo "shadcn-drift: all passed"
exit "$failed"
