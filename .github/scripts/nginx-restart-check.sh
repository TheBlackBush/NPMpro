#!/usr/bin/env sh
# Kills the nginx master of a running, set-up NPMpro container with SIGKILL (its workers survive and hold the ports) and
# checks that nginx comes back by itself: a new master, a healthy container, the API answering and a host save working.
# Usage: CHECK_PASSWORD=... nginx-restart-check.sh [container name] [base URL]
set -eu
name=${1:-npmpro}
base=${2:-https://127.0.0.1:81}
: "${CHECK_PASSWORD:?CHECK_PASSWORD is not set}"
jar=$(mktemp)
host_id=
# the test host goes on success and on failure
cleanup() {
	[ -z "$host_id" ] || curl -sSk -b "$jar" -X DELETE "$base/api/nginx/dead-hosts/$host_id" > /dev/null || true
	rm -f "$jar"
}
trap cleanup EXIT

old=$(docker exec "$name" cat /run/nginx/nginx.pid)
docker exec "$name" kill -9 "$old"

new=$old
for _ in $(seq 1 30); do
	new=$(docker exec "$name" cat /run/nginx/nginx.pid 2> /dev/null || echo "$old")
	if [ "$new" != "$old" ] && docker exec "$name" grep -q '^nginx: master' "/proc/$new/cmdline" 2> /dev/null; then break; fi
	sleep 1
done
if [ "$new" = "$old" ]; then
	echo "::error::nginx did not start again within 30 seconds after its master was killed"
	exit 1
fi
echo "new master $new"

# every nginx process belongs to the new master or is the master
stray=$(docker exec "$name" sh -c 'for d in /proc/[0-9]*; do
	case "$(tr "\0" " " < "$d/cmdline" 2> /dev/null)" in "nginx: worker"*|"nginx: cache"*) sed "s/^[0-9]* ([^)]*) . \([0-9]*\) .*/\1 ${d#/proc/}/" "$d/stat" ;; esac
done' | awk -v master="$new" '$1 != master {print $2}')
if [ -n "$stray" ]; then
	echo "::error::nginx processes of the killed master are still running: $stray"
	exit 1
fi

# Docker's own status stays healthy until its next probe, so the check runs here
ok=0
for _ in $(seq 1 24); do
	if docker exec "$name" healthcheck.sh > /dev/null 2>&1; then ok=1; break; fi
	sleep 5
done
if [ "$ok" != 1 ]; then
	echo "::error::the health check still fails after the nginx master was killed"
	exit 1
fi

curl -sSfk "$base/api" | jq -e '.status == "OK"' > /dev/null
login=$(jq -n --arg secret "$CHECK_PASSWORD" '{identity: "admin@example.com", $secret}')
curl -sSfk -c "$jar" -H 'content-type: application/json' -d "$login" "$base/api/tokens" > /dev/null
created=$(curl -sSk -b "$jar" -H 'content-type: application/json' -d '{"domain_names":["restart-check.example.com"]}' \
	-w '\n%{http_code}' "$base/api/nginx/dead-hosts")
code=$(echo "$created" | tail -n 1)
body=$(echo "$created" | sed '$d')
host_id=$(echo "$body" | jq -r '.id // empty' 2> /dev/null || true)
if [ "$code" != 200 ] && [ "$code" != 201 ]; then
	echo "::error::saving a host after the restart answered $code: $body"
	exit 1
fi
if [ -z "$host_id" ]; then
	echo "::error::saving a host answered $code without an id: $body"
	exit 1
fi
echo "nginx came back after its master was killed"
