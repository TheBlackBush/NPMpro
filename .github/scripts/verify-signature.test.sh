#!/usr/bin/env sh
# Tests verify-signature.sh with a stub cosign. Run from the repository root.
script="$PWD/.github/scripts/verify-signature.sh"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
failed=0
mkdir "$dir/bin"
# fails while the counter file holds fewer than $STUB_PASS_AFTER calls, then succeeds; logs its arguments
cat > "$dir/bin/cosign" <<'STUB'
#!/usr/bin/env sh
echo "$*" >> "$STUB_DIR/args"
n="$(cat "$STUB_DIR/count" 2> /dev/null || echo 0)"
n=$((n + 1))
echo "$n" > "$STUB_DIR/count"
if [ "$n" -gt "$STUB_PASS_AFTER" ]; then exit 0; fi
echo "${STUB_MSG:-Error: no signatures found}" >&2
exit 1
STUB
chmod +x "$dir/bin/cosign"

# run <pass after N failures> <mode> [max seconds]: sets code and out
run() {
    rm -f "$dir/count" "$dir/args"
    out="$(PATH="$dir/bin:$PATH" STUB_DIR="$dir" STUB_PASS_AFTER="$1" VERIFY_SIGNATURE_SLEEP=0 \
        bash "$script" "ghcr.io/x/y@sha256:abc" "$2" ${3:+"$3"} 2>&1)"
    code=$?
}
expect() {
    [ "$code" = "$1" ] || { echo "FAIL: $2: exit $code, wanted $1: $out"; failed=1; }
}
has() {
    case "$out" in *"$1"*) ;; *) echo "FAIL: $2: output lacks '$1': $out"; failed=1 ;; esac
}
hasnot() {
    case "$out" in *"$1"*) echo "FAIL: $2: output has '$1': $out"; failed=1 ;; esac
}

run 0 strict 60
expect 0 "first try"
has "signed and verified: ghcr.io/x/y@sha256:abc" "first try"
[ "$(cat "$dir/count")" = 1 ] || { echo "FAIL: first try used more than one call"; failed=1; }
grep -qF -- '--certificate-identity-regexp ^https://github.com/TheBlackBush/NPMpro/\.github/workflows/build\.yml@refs/(heads/develop|tags/v.+)$ ' "$dir/args" || { echo "FAIL: identity not passed"; failed=1; }
grep -q -- '--certificate-oidc-issuer https://token.actions.githubusercontent.com' "$dir/args" || { echo "FAIL: issuer not passed"; failed=1; }

run 3 strict 600
expect 0 "late signature, strict"
has "signed and verified" "late signature, strict"
has "attempt 3" "late signature, strict"
[ "$(cat "$dir/count")" = 4 ] || { echo "FAIL: late signature made $(cat "$dir/count") calls, wanted 4"; failed=1; }

run 1000 strict 30
expect 1 "never signed, strict"
has "::error::" "never signed, strict"
has "no signatures found" "never signed, strict"
hasnot "::warning::" "never signed, strict"

run 1000 warn 30
expect 0 "never signed, warn"
has "::warning::" "never signed, warn"
hasnot "::error::" "never signed, warn"

run 2 warn 600
expect 0 "late signature, warn"
hasnot "::warning::" "late signature, warn"

STUB_MSG='Error: no matching attestations: failed to verify certificate identity: none of the expected identities matched'
export STUB_MSG
run 1000 warn 600
expect 1 "wrong identity, warn"
has "::error::" "wrong identity, warn"
hasnot "::warning::" "wrong identity, warn"
[ "$(cat "$dir/count")" = 1 ] || { echo "FAIL: wrong identity was retried"; failed=1; }
run 1000 strict 600
expect 1 "wrong identity, strict"
unset STUB_MSG

run 0 bogus 30
expect 2 "bad mode"
run 0 "" 
expect 2 "missing mode"
out="$(bash "$script" 2>&1)"; code=$?
expect 2 "no arguments"
run 0 strict abc
expect 2 "max seconds not a number"

[ "$failed" = 0 ] && echo "verify-signature tests passed"
exit "$failed"
