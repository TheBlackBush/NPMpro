#!/usr/bin/env sh
# dinit starts nginx through this. After a master that was killed, its workers keep the ports and the sockets, so every
# restart would fail with "address in use": end those workers first, drop sockets no live master owns, then start nginx.
# A worker whose parent is a live master is never touched. Everything the tests need to move is a variable or a function.
# A port nginx needs that another process holds would make nginx exit and dinit give up: wait for it to be free instead.
RUN_DIR="${NPMPRO_TEST_NGINX_RUN_DIR:-/run}"
PID_FILE="${NPMPRO_TEST_NGINX_PID_FILE:-$RUN_DIR/nginx/nginx.pid}"
PROC_DIR="${NPMPRO_TEST_NGINX_PROC_DIR:-/proc}"
WAIT_SECONDS="${NPMPRO_TEST_NGINX_RUN_WAIT:-10}"

proc_title() { cat "$PROC_DIR/$1/cmdline" 2> /dev/null | tr '\0' ' '; }

# the uid of a process (the first number of the Uid line)
proc_uid() { awk '/^Uid:/ {print $2; exit}' "$PROC_DIR/$1/status" 2> /dev/null; }

# the parent: field 4 of stat, after the command name in parentheses (which may hold spaces)
proc_parent() { sed 's/^.*) [A-Za-z] //; s/ .*//' "$PROC_DIR/$1/stat" 2> /dev/null; }

master_alive() {
    pid="$(cat "$PID_FILE" 2> /dev/null)"
    case "$pid" in "" | *[!0-9]*) return 1 ;; esac
    case "$(proc_title "$pid")" in "nginx: master process"*) return 0 ;; esac
    return 1
}

# "pid uid" of every worker and cache process that no live master owns
leftovers() {
    for dir in "$PROC_DIR"/[0-9]*; do
        [ -d "$dir" ] || continue
        pid="${dir##*/}"
        case "$(proc_title "$pid")" in
            "nginx: worker process"* | "nginx: cache "*) ;;
            *) continue ;;
        esac
        case "$(proc_title "$(proc_parent "$pid")")" in "nginx: master process"*) continue ;; esac
        echo "$pid $(proc_uid "$pid")"
    done
}

# Plain kill reaches a process of the same user, and root's too; root without CAP_KILL (a container that drops
# capabilities) still holds SETUID, which the workers' user switch needs, and signals as the worker's user.
send_signal() {
    kill "-$1" "$2" 2> /dev/null && return 0
    [ "$(id -u)" = "0" ] && [ "$3" != "0" ] && setpriv --reuid "$3" --regid "$3" --clear-groups kill "-$1" "$2" 2> /dev/null
}

signal_leftovers() {
    leftovers | while read -r pid uid; do
        send_signal "$1" "$pid" "$uid" || echo "nginx-run: could not send $1 to process $pid (uid $uid)" >&2
    done
}

end_leftovers() {
    [ -n "$(leftovers)" ] || return 0
    signal_leftovers QUIT
    waited=0
    while [ -n "$(leftovers)" ] && [ "$waited" -lt "$WAIT_SECONDS" ]; do
        sleep 1
        waited=$((waited + 1))
    done
    [ -z "$(leftovers)" ] || signal_leftovers KILL
    return 0
}

# "port/protocol holder" for each listener on an address and port nginx binds. busybox netstat labels v6 sockets tcp/udp
# too, so the address tells the family: a v4 listener blocks the v4 binding, a v6 one the v6 binding, and a v6 wildcard
# (normally dual-stack) both; a wildcard (0.0.0.0, ::) or an equal address blocks. The holder is "name (pid N)" or
# "a process outside this container".
port_holders() {
    http="${HTTP_PORT:-80}"
    https="${HTTPS_PORT:-443}"
    admin="${NPM_PORT:-81}"
    v4="${IPV4_BINDING:-0.0.0.0}"
    admin_v4="${NPM_IPV4_BINDING:-0.0.0.0}"
    v6="${IPV6_BINDING:-[::]}"
    admin_v6="${NPM_IPV6_BINDING:-[::]}"
    # entries: family,address,port,protocol
    want="4,$admin_v4,$admin,tcp 4,$v4,$https,tcp"
    [ "${DISABLE_HTTP:-false}" = "true" ] || want="$want 4,$v4,$http,tcp"
    [ "${DISABLE_H3_QUIC:-false}" = "true" ] || want="$want 4,$v4,$https,udp"
    if [ "${DISABLE_IPV6:-false}" != "true" ]; then
        want="$want 6,$admin_v6,$admin,tcp 6,$v6,$https,tcp"
        [ "${DISABLE_HTTP:-false}" = "true" ] || want="$want 6,$v6,$http,tcp"
        [ "${DISABLE_H3_QUIC:-false}" = "true" ] || want="$want 6,$v6,$https,udp"
    fi
    ${NPMPRO_TEST_NETSTAT:-netstat -ltunp} 2> /dev/null | awk -v want="$want" '
        function bare(a) { gsub(/[][]/, "", a); return a }
        function any(a) { return a == "" || a == "0.0.0.0" || a == "::" || a == "*" }
        BEGIN { count = split(want, entries, " ") }
        $1 ~ /^(tcp|udp)/ {
            addr = $4; sub(/:[0-9]+$/, "", addr); addr = bare(addr)
            port = $4; sub(/^.*:/, "", port)
            family = (addr ~ /:/) ? "6" : "4"; proto = substr($1, 1, 3); key = port "/" proto
            hit = 0
            for (i = 1; i <= count; i++) {
                split(entries[i], e, ",")
                if ((e[1] == family || addr == "::") && e[3] == port && e[4] == proto && (any(addr) || any(bare(e[2])) || addr == bare(e[2]))) hit = 1
            }
            if (!hit || seen[key]++) next
            owner = ""; for (i = ($6 == "LISTEN" ? 7 : 6); i <= NF; i++) owner = owner (owner == "" ? "" : " ") $i
            if (match(owner, /^[0-9]+\//)) { name = substr(owner, RSTART + RLENGTH); print key " " (name == "" ? "a process" : name) " (pid " substr(owner, 1, RLENGTH - 1) ")" }
            else print key " a process outside this container"
        }' 2> /dev/null
}

# poll every 2 seconds while a port is held; the same line at most every 60 seconds. A missing or failing netstat ends it.
wait_for_ports() {
    poll="${NPMPRO_TEST_NGINX_POLL:-2}"
    repeat="${NPMPRO_TEST_NGINX_REPEAT:-60}"
    last_text=""
    last_at=0
    while :; do
        text="$(port_holders | sed 's/^\([^ ]*\) \(.*\)$/port \1, in use by \2/' | head -n 1)"
        [ -n "$text" ] || return 0
        now="$(date +%s)"
        if [ "$text" != "$last_text" ] || [ $((now - last_at)) -ge "$repeat" ]; then
            echo "nginx-run: waiting for $text" >&2
            last_text="$text"
            last_at="$now"
        fi
        sleep "$poll"
    done
}

start() {
    if ! master_alive; then
        end_leftovers
        rm -f "$RUN_DIR/nginx.sock" "$RUN_DIR/nginx-control.sock"
        wait_for_ports
    fi
    exec "${NPMPRO_TEST_NGINX_BIN:-nginx}" -e stderr -l unix:/run/nginx-control.sock
}

[ "${NPMPRO_TEST_NGINX_RUN_SOURCE_ONLY:-}" = "1" ] || start
