#!/usr/bin/env sh
# Runs NPMpro's real log lines through a real CrowdSec with the collection published on the hub, and looks for the
# bot detection check in the page that CrowdSec sends (docker.yml, job crowdsec-parser). Separate steps, so a failed
# download and a failed check look different.
# cscli uses the hub branch of its version (master for the newest release), like the users of $CROWDSEC_IMAGE.
# Usage: crowdsec-parser-check.sh download            start CrowdSec ($CROWDSEC_IMAGE), install the collection
#        crowdsec-parser-check.sh parse <folder>      explain the lines of the folder log-sample-check.js wrote
#        crowdsec-parser-check.sh challenge           put the check of CrowdSec's page into NPMpro's page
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
	retry "cscli collections install" docker exec "$name" cscli collections install TheBlackBush/npmpro crowdsecurity/appsec-bot-challenge
	command -v luajit > /dev/null || retry "luajit" sudo apt-get install -y luajit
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

# the page of the bot detection as the bouncer gets it, through the code that puts its check into NPMpro's page
challenge() {
	scripts="$(dirname "$0")"
	files="$scripts/../../rootfs/usr/local"
	work="$(mktemp -d)"
	printf 'listen_addr: 0.0.0.0:7422\nappsec_configs:\n  - crowdsecurity/appsec-bot-*\nname: appsec\nsource: appsec\nlabels:\n  type: appsec\n' > "$work/appsec.yaml"
	docker exec "$name" mkdir -p /etc/crowdsec/acquis.d
	docker cp "$work/appsec.yaml" "$name:/etc/crowdsec/acquis.d/appsec.yaml"
	key="$(docker exec "$name" cscli bouncers add challenge-check -o raw)"
	docker restart "$name" > /dev/null
	url="http://$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$name"):7422/"
	for attempt in $(seq 1 45); do
		curl -s --max-time 10 "$url" -H "X-Crowdsec-Appsec-Api-Key: $key" -H "X-Crowdsec-Appsec-Ip: 203.0.113.9" \
			-H "X-Crowdsec-Appsec-Uri: /" -H "X-Crowdsec-Appsec-Host: check.example.com" -H "X-Crowdsec-Appsec-Verb: GET" \
			-H "X-Crowdsec-Appsec-User-Agent: Mozilla/5.0" > "$work/answer.json" || true
		jq -rj '.user_body_content // empty' "$work/answer.json" > "$work/page.html" 2> /dev/null || true
		[ -s "$work/page.html" ] && break
		if [ "$attempt" -eq 45 ]; then
			head -c 300 "$work/answer.json"
			docker logs --tail 50 "$name"
			echo "::error title=No bot detection page::CrowdSec did not answer with its bot detection page"
			exit 1
		fi
		sleep 2
	done
	luajit "$scripts/challenge-page-check.lua" "$files/share/lua/5.1/npmpro_pages.lua" "$files/nginx/html/npmpro/challenge.html" "$work/page.html" || {
		echo "::error title=CrowdSec's bot detection page changed::npmpro_pages.lua does not find the check in it: visitors see CrowdSec's own page"
		exit 1
	}
}

case "${1:-}" in
download) download ;;
parse) parse "$2" ;;
challenge) challenge ;;
*)
	echo "usage: crowdsec-parser-check.sh download | parse <folder> | challenge" >&2
	exit 2
	;;
esac
