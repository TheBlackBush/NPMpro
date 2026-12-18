#!/usr/bin/env sh
# dinit starts nginx through this. After a master that was killed, its workers keep the ports and the sockets, so every
# restart would fail with "address in use": end those workers first, drop sockets no live master owns, then start nginx.
# A worker whose parent is a live master is never touched. Everything the tests need to move is a variable or a function.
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

start() {
    if ! master_alive; then
        end_leftovers
        rm -f "$RUN_DIR/nginx.sock" "$RUN_DIR/nginx-control.sock"
    fi
    exec "${NPMPRO_TEST_NGINX_BIN:-nginx}" -e stderr -l unix:/run/nginx-control.sock
}

[ "${NPMPRO_TEST_NGINX_RUN_SOURCE_ONLY:-}" = "1" ] || start
