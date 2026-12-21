#!/usr/bin/env bash
# Usage: verify-signature.sh <image@digest> <strict|warn> [max seconds, default 360]
# Retries cosign verify until it succeeds or the planned waits add up to the limit. Docker Hub can list a new
# signature minutes late. strict exits 1 on a timeout, warn prints a warning and exits 0.
# Only cosign's "no signatures found" is retried; any other failure (wrong identity, bad signature, bad reference) fails
# at once in both modes. VERIFY_SIGNATURE_SLEEP overrides the sleep between tries (tests use 0); the limit counts the
# larger of the real time and the planned waits.
set -u
image="${1:-}"
mode="${2:-}"
max="${3:-360}"
if [ -z "$image" ] || { [ "$mode" != strict ] && [ "$mode" != warn ]; }; then
	echo "usage: verify-signature.sh <image@digest> <strict|warn> [max seconds]" >&2
	exit 2
fi
case "$max" in
'' | *[!0-9]*)
	echo "max seconds must be a number: $max" >&2
	exit 2
	;;
esac

echo "waiting up to ${max}s for a verifiable signature of $image (mode $mode)"
planned=0
start=$SECONDS
attempt=0
out=""
delay=0
while :; do
	attempt=$((attempt + 1))
	sleep "${VERIFY_SIGNATURE_SLEEP:-$delay}"
	if out="$(cosign verify "$image" \
		--certificate-identity-regexp '^https://github.com/TheBlackBush/NPMpro/\.github/workflows/build\.yml@refs/(heads/develop|tags/v.+)$' \
		--certificate-oidc-issuer https://token.actions.githubusercontent.com 2>&1 > /dev/null)"; then
		echo "signed and verified: $image (attempt $attempt)"
		exit 0
	fi
	echo "attempt $attempt after ${planned}s: ${out##*$'\n'}"
	case "$out" in
	*"no signatures found"*) ;;
	*)
		echo "::error::the signature of $image is present but does not verify: ${out##*$'\n'}"
		exit 1
		;;
	esac
	spent=$((SECONDS - start))
	[ "$spent" -gt "$planned" ] && planned="$spent"
	next=$((delay < 60 ? delay + 10 : 60))
	[ "$delay" -eq 0 ] && next=10
	if [ $((planned + next)) -gt "$max" ]; then
		break
	fi
	delay="$next"
	planned=$((planned + delay))
done
if [ "$mode" = strict ]; then
	echo "::error::the signature of $image could not be verified in ${max}s: ${out##*$'\n'}"
	exit 1
fi
echo "::warning::the signature of $image was not listed within ${max}s (${out##*$'\n'}), check it again later"
exit 0
