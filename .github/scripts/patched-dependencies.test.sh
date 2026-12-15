#!/usr/bin/env sh
# Tests patched-dependencies.js on a copy of the frontend's files, each case with one change. Run from the repository
# root.
script=.github/scripts/patched-dependencies.js
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
failed=0
radix="$(node -p 'require("./frontend/package.json").dependencies["radix-ui"]')"
select="$(sed -nE "s|^  '@radix-ui/react-select@([0-9.]+)': patches/.*|\1|p" frontend/pnpm-workspace.yaml)"

fresh() { cp frontend/package.json frontend/pnpm-workspace.yaml frontend/pnpm-lock.yaml "$dir/"; }
# $1: what the case is, $2: file in the copy, $3: sed expression, $4: text the output must contain
refuse() {
    fresh
    sed -i "$3" "$dir/$2"
    if cmp -s "frontend/$2" "$dir/$2"; then
        echo "FAIL: $1: the sed expression changed nothing"
        failed=1
    elif out="$(node "$script" "$dir" 2>&1)"; then
        echo "FAIL: $1: accepted"
        failed=1
    elif ! printf '%s\n' "$out" | grep -F -q -- "$4"; then
        echo "FAIL: $1: refused without \"$4\":"
        printf '%s\n' "$out"
        failed=1
    fi
}

fresh
out="$(node "$script" "$dir" 2>&1)" || { echo "FAIL: the files of the repository are refused:"; printf '%s\n' "$out"; failed=1; }

refuse "a patch of a version the lockfile lacks" pnpm-workspace.yaml "s|react-select@$select'|react-select@0.0.1'|" \
    "the patch of @radix-ui/react-select@0.0.1 fits no installed version (the lockfile has $select)"
refuse "a lockfile that moved past the patch" pnpm-lock.yaml "s|react-select@$select|react-select@9.9.9|" \
    "the patch of @radix-ui/react-select@$select fits no installed version (the lockfile has 9.9.9)"
refuse "an update without its lockfile" package.json "s|\"radix-ui\": \"$radix\"|\"radix-ui\": \"9.9.9\"|" \
    "package.json wants radix-ui 9.9.9, the lockfile has $radix"
refuse "a lockfile without packages" pnpm-lock.yaml "s|^packages:|other:|" "lists no packages"
refuse "a workspace file without patches" pnpm-workspace.yaml "s|^patchedDependencies:|other:|" "lists no patched packages"
refuse "a package.json without dependencies" package.json 's|ependencies": {|other": {|' "lists no dependencies"

[ "$failed" = 0 ] && echo "patched-dependencies: all passed"
exit "$failed"
