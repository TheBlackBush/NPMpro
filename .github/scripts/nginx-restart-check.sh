#!/usr/bin/env sh
# Kills the nginx master of a running, set-up NPMpro container with SIGKILL (its workers survive and hold the ports) and
# checks that nginx comes back by itself: a new master, a healthy container, the API answering and a host save working.
# Usage: CHECK_PASSWORD=... nginx-restart-check.sh [container name] [base URL]
set -eu
name=${1:-npmpro}
base=${2:-https://127.0.0.1:81}
: "${CHECK_PASSWORD:?CHECK_PASSWORD is not set}"
jar=$(mktemp)
trap 'rm -f "$jar"' EXIT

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

status=starting
for _ in $(seq 1 24); do
	status=$(docker inspect -f '{{.State.Health.Status}}' "$name")
	[ "$status" = healthy ] && break
	sleep 5
done
if [ "$status" != healthy ]; then
	echo "::error::the container is $status after the nginx master was killed"
	exit 1
fi

curl -sSfk "$base/api" | jq -e '.status == "OK"' > /dev/null
login=$(jq -n --arg secret "$CHECK_PASSWORD" '{identity: "admin@example.com", $secret}')
curl -sSfk -c "$jar" -H 'content-type: application/json' -d "$login" "$base/api/tokens" > /dev/null
created=$(curl -sSk -b "$jar" -H 'content-type: application/json' -d '{"domain_names":["restart-check.example.com"]}' \
	-w '\n%{http_code}' "$base/api/nginx/dead-hosts")
code=$(echo "$created" | tail -n 1)
if [ "$code" != 200 ] && [ "$code" != 201 ]; then
	echo "::error::saving a host after the restart answered $code: $(echo "$created" | head -n 1)"
	exit 1
fi
id=$(echo "$created" | head -n 1 | jq -r .id)
curl -sSfk -b "$jar" -X DELETE "$base/api/nginx/dead-hosts/$id" > /dev/null
echo "nginx came back after its master was killed"
