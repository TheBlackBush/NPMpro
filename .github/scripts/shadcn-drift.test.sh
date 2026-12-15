#!/usr/bin/env sh
# Tests shadcn-drift.sh in a small project with a stand-in for the shadcn CLI that answers from a folder. Run from the
# repository root.
script="$PWD/.github/scripts/shadcn-drift.sh"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
failed=0

mkdir "$dir/bin"
# answers `pnpm exec shadcn add <name> --dry-run`, `--diff [file]` and `--view [file]` the way the CLI does: --dry-run
# lists every file with its verdict, the other two print at most five files unless one is named, and the text in a
# frame. $REGISTRY holds the registry's files; sidebar also brings the hook use-mobile, and sheet and sidebar bring the
# files of $EXTRA first
cat > "$dir/bin/pnpm" << 'CLI'
#!/usr/bin/env sh
name="$4"
mode="$5"
case " ${BROKEN:-} " in *" $name "*) echo "Something went wrong."; exit 1 ;; esac
[ -n "${TOUCH:-}" ] && echo change >> "$TOUCH"
own="src/components/ui/$name.jsx"
[ "$name" = use-mobile ] && own=src/hooks/use-mobile.js
files="$own"
[ "$name" = sidebar ] && [ -z "${DROP:-}" ] && files="src/hooks/use-mobile.js $own"
case "$name" in sheet | sidebar) files="${EXTRA:-} $files" ;; esac
[ -n "${6:-}" ] && files="$6"
verdict() {
    if [ "$1" = "${UNKNOWN:-}" ]; then echo merge
    elif [ ! -f "$1" ]; then echo create
    elif cmp -s "$1" "$REGISTRY/$(basename "$1")"; then echo skip
    else echo overwrite
    fi
}
total="$(echo "$files" | wc -w)"
echo "┌ shadcn add $name (dry run)"
echo "│"
if [ "$mode" = --dry-run ]; then
    [ "$name" = "${MISCOUNT:-}" ] && total=$((total + 1))
    echo "├ Files ($((total))) ~1 overwrite"
    for file in $files; do
        case "$(verdict "$file")" in
            create) echo "│ + $file  create" ;;
            overwrite) echo "│ ~ $file  overwrite" ;;
            skip) echo "│ = $file  skip (identical)" ;;
            *) echo "│ ? $file  merge" ;;
        esac
    done
    printf '│\n├ Dependencies (1)\n│ + cn\n│\n│ Run with --diff to view changes.\n'
    echo "└ Run without --dry-run to apply."
    exit 0
fi
shown=0
for file in $files; do
    shown=$((shown + 1))
    [ "$shown" -gt 5 ] && break
    copy="$REGISTRY/$(basename "$file")"
    if [ "$mode" = --view ]; then
        count=$(($(grep -c '' "$copy") + 1))
        [ "$name" = "${SHORT:-}" ] && count=$((count - 1))
        announce="$count lines"
        [ "$name" = "${NOCOUNT:-}" ] && announce=
        echo "├ $file ($(verdict "$file")) $announce"
        echo "│ ┌────"
        if [ "$name" = "${CUT:-}" ]; then head -n 1 "$copy"; else cat "$copy"; echo; fi | sed 's/^/│ │ /'
        echo "│ └────"
    else
        echo "├ $file ($(verdict "$file"))"
    fi
done
[ "$total" -gt 5 ] && echo "  Showing 5 of $((total)) files. Use $mode <path> to view a specific file."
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
grep -q '^Could not compare 1 file\.$' "$dir/out" || fail "the count of one file"
BROKEN="badge sheet"
check "two parts the CLI cannot compare" 0 "Could not compare 2 files." "Every file matches"
unset BROKEN

fresh
DROP=1
export DROP
check "a file outside ui that no run lists" 0 "- use-mobile" "Every file matches"
unset DROP

fresh
echo one > "$REGISTRY/use-new.js"
EXTRA=src/hooks/use-new.js
export EXTRA
check "a new file outside ui" 0 \
    "| \`src/hooks/use-new.js\` | none, we do not have it: \`sheet\` brings it |" "Every file matches"
[ "$(grep -c use-new "$dir/out")" -eq 1 ] || fail "a new file that two components bring has two rows"

fresh
echo one > "$REGISTRY/new.jsx"
EXTRA=src/components/ui/new.jsx
check "a new file in ui" 0 \
    "| \`src/components/ui/new.jsx\` | none, we do not have it: \`sheet\` brings it |" "Every file matches"

# use-mobile.js is the sixth file of sidebar, and its registry version moved
sixth() {
    fresh
    EXTRA=
    for part in a b c d e; do
        echo one > "$REGISTRY/$part.jsx"
        cp "$REGISTRY/$part.jsx" src/components/ui/
        EXTRA="$EXTRA src/components/ui/$part.jsx"
    done
    echo three >> "$REGISTRY/use-mobile.js"
}
sixth
check "a sixth file with a baseline" 0 \
    "| \`src/hooks/use-mobile.js\` | yes: port the upstream change by hand |" "Not compared"
sixth
rm ../.github/shadcn-baseline/use-mobile.js
check "a sixth file without a baseline" 0 "| \`src/hooks/use-mobile.js\` | yes, but no baseline" "Every file matches"
sixth
rm ../.github/shadcn-baseline/use-mobile.js
echo local > src/hooks/use-mobile.js
check "a sixth file without a mark or baseline" 0 "| \`src/hooks/use-mobile.js\` | none: \`add --overwrite\` |" \
    "Every file matches"

fresh
echo one > "$REGISTRY/use-new.js"
echo two > src/hooks/use-new.js
EXTRA=src/hooks/use-new.js
UNKNOWN=src/hooks/use-new.js
export UNKNOWN
check "a verdict the script does not know" 0 "- sidebar" "Every file matches"
unset UNKNOWN EXTRA

fresh
MISCOUNT=sidebar
export MISCOUNT
check "a file count that does not fit the list" 0 "- sidebar" "Every file matches"
unset MISCOUNT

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
