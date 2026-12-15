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
case " ${BROKEN:-} " in *" $name "*) echo "Something went wrong."; exit 1 ;; esac
[ -n "${TOUCH:-}" ] && echo change >> "$TOUCH"
own="src/components/ui/$name.jsx"
[ "$name" = use-mobile ] && own=src/hooks/use-mobile.js
files="$own"
[ "$name" = sidebar ] && [ -z "${DROP:-}" ] && files="$own src/hooks/use-mobile.js"
[ -n "${6:-}" ] && files="$6"
echo "┌ shadcn add $name (dry run)"
for file in $files; do
    copy="$REGISTRY/$(basename "$file")"
    verdict=overwrite
    cmp -s "$file" "$copy" && verdict=skip
    if [ "$mode" = --view ]; then
        count=$(($(grep -c '' "$copy") + 1))
        [ "$name" = "${SHORT:-}" ] && count=$((count - 1))
        announce="$count lines"
        [ "$name" = "${NOCOUNT:-}" ] && announce=
        echo "├ $file ($verdict) $announce"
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
    cat "$dir/err" 2> /dev/null
    failed=1
}
# check <what> <exit status> <text the report must have> [text it must not have]; the changes are committed first, as
# the script wants a clean src
check() {
    git add .. && git -c user.name=test -c user.email=test@example.com commit -q --allow-empty -m change
    status=0
    : > "$dir/err"
    sh ../.github/scripts/shadcn-drift.sh > "$dir/out" 2>&1 || status=$?
    if [ "$status" -ne "$2" ]; then fail "$1: exit status $status"; return; fi
    grep -F -q -- "$3" "$dir/out" || fail "$1: the report lacks \"$3\""
    if [ -n "${4:-}" ] && grep -F -q -- "$4" "$dir/out"; then fail "$1: the report has \"$4\""; fi
}
# err <what> <exit status> <text stderr must have>: stdout and stderr are kept apart
err() {
    git add .. && git -c user.name=test -c user.email=test@example.com commit -q --allow-empty -m change
    status=0
    sh ../.github/scripts/shadcn-drift.sh > "$dir/out" 2> "$dir/err" || status=$?
    if [ "$status" -ne "$2" ]; then fail "$1: exit status $status"; return; fi
    grep -F -q -- "$3" "$dir/err" || fail "$1: stderr lacks \"$3\""
}
# take <what> <exit status> <text stderr must have> [file ...]: --take leaves the baseline untouched when it fails
take() {
    what="$1"
    want="$2"
    text="$3"
    shift 3
    status=0
    sh ../.github/scripts/shadcn-drift.sh --take "$@" > "$dir/out" 2> "$dir/err" || status=$?
    [ "$status" -eq "$want" ] || fail "$what: exit status $status"
    grep -F -q -- "$text" "$dir/err" || fail "$what: stderr lacks \"$text\""
    [ -z "$(git status --porcelain ../.github)" ] || fail "$what: the baseline changed"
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

fresh
DROP=1
export DROP
check "a file outside ui that no run lists" 0 "- use-mobile" "Every file matches"
unset DROP

fresh
BROKEN="sheet"
export BROKEN
check "a component already in the errors" 0 "- sheet" "Every file matches"
[ "$(grep -c '^- sheet$' "$dir/out")" -eq 1 ] || fail "a component already in the errors is listed twice"
unset BROKEN

fresh
BROKEN="badge sheet sidebar"
export BROKEN
err "every component fails" 1 "No component could be compared."
unset BROKEN

fresh
TOUCH=src/components/ui/badge.jsx
export TOUCH
err "the CLI changes a file under src" 1 "The shadcn CLI changed files under frontend/src:"
unset TOUCH

fresh
echo three >> "$REGISTRY/sheet.jsx"
SHORT=sheet
export SHORT
take "a copy with more lines than announced" 1 \
    "did not print the registry's version of src/components/ui/sheet.jsx" src/components/ui/sheet.jsx
unset SHORT

fresh
echo three >> "$REGISTRY/sheet.jsx"
NOCOUNT=sheet
export NOCOUNT
take "an answer without a line count" 1 \
    "did not print the registry's version of src/components/ui/sheet.jsx" src/components/ui/sheet.jsx
unset NOCOUNT

fresh
rm -rf ../.github/shadcn-baseline
check "a missing baseline folder" 0 "| \`src/components/ui/sheet.jsx\` | yes, but no baseline" "Not compared"

fresh
rm ../.github/shadcn-baseline/*
check "an empty baseline folder" 0 "| \`src/components/ui/sheet.jsx\` | yes, but no baseline" "Not compared"

fresh
take "--take without a file" 1 "Name the files:"

fresh
status=0
sh ../.github/scripts/shadcn-drift.sh > "$dir/out" 2> "$dir/err" || status=$?
[ "$status" -eq 0 ] || fail "a clean run: exit status $status"
[ ! -s "$dir/err" ] || fail "a clean run wrote to stderr"

[ "$failed" = 0 ] && echo "shadcn-drift: all passed"
exit "$failed"
