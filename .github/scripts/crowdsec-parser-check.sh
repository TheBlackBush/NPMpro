#!/usr/bin/env sh
# Runs NPMpro's real log lines through a real CrowdSec with the collection published on the hub (docker.yml, job
# crowdsec-parser). Two steps, so a failed download and a parser that no longer reads our lines look different.
# cscli uses the hub branch of its version (master for the newest release), like the users of $CROWDSEC_IMAGE.
# Usage: crowdsec-parser-check.sh download            start CrowdSec ($CROWDSEC_IMAGE), install the collection
#        crowdsec-parser-check.sh parse <folder>      explain the lines of the folder log-sample-check.js wrote
set -eu

name="${CROWDSEC_CONTAINER:-crowdsec-parser}"
wait="${RETRY_WAIT:-20}"

download_failed() {
	echo "::error title=CrowdSec download failed::$1 (this says nothing about our log lines, run the job again)"
	exit 1
}

# $1 names the step, the rest is the command; a collection the hub does not have is not a download problem
retry() {
	step="$1"
	shift
	for attempt in 1 2 3; do
		if out="$("$@" 2>&1)"; then
			echo "$out"
			return 0
		fi
		echo "$out"
		case "$step:$out" in
		"cscli collections install:"*"not found"* | "cscli collections install:"*"can't find"*)
			echo "::error title=CrowdSec collection missing::the hub has no TheBlackBush/npmpro collection (not published or renamed)"
			exit 1
			;;
		esac
		echo "$step failed (attempt $attempt of 3)"
		[ "$attempt" -lt 3 ] && sleep "$wait"
	done
	download_failed "$step failed three times"
}

download() {
	retry "docker pull" docker pull --quiet "$CROWDSEC_IMAGE"
	# cscli explain signs in to the local API, so the container runs it; nothing is sent to CrowdSec
	docker run -d --name "$name" -e DISABLE_ONLINE_API=true -e CROWDSEC_BYPASS_DB_VOLUME_CHECK=true "$CROWDSEC_IMAGE"
	for attempt in $(seq 1 60); do
		docker exec "$name" cscli lapi status > /dev/null 2>&1 && break
		if [ "$attempt" -eq 60 ]; then
			docker logs --tail 50 "$name"
			download_failed "CrowdSec did not start within two minutes"
		fi
		sleep 2
	done
	retry "cscli hub update" docker exec "$name" cscli hub update
	retry "cscli collections install" docker exec "$name" cscli collections install TheBlackBush/npmpro
	docker exec "$name" cscli parsers list
}

parse() {
	folder="$1"
	docker cp "$folder" "$name:/samples"
	for file in "$folder"/*.log; do
		log="$(basename "$file")"
		# the check names a failed cscli, not the parser
		docker exec "$name" cscli explain -v --type npmpro --file "/samples/$log" > "$folder/$log.explain.txt" || {
			cat "$folder/$log.explain.txt"
			: > "$folder/$log.explain.failed"
		}
	done
	node "$(dirname "$0")/crowdsec-explain-check.js" "$folder"
}

case "${1:-}" in
download) download ;;
parse) parse "$2" ;;
*)
	echo "usage: crowdsec-parser-check.sh download | parse <folder>" >&2
	exit 2
	;;
esac
