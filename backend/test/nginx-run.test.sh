#!/usr/bin/env sh
# Tests rootfs/usr/local/bin/nginx-run.sh and the master check of healthcheck.sh against a fake /proc and a fake /run.
# Run from backend/: sh test/nginx-run.test.sh
set -u

BIN="$(cd "$(dirname "$0")/../.." && pwd)/rootfs/usr/local/bin"
failures=0
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

check() {
    if [ "$2" = "0" ]; then
        echo "ok: $1"
    else
        echo "FAIL: $1"
        failures=$((failures + 1))
    fi
}

# fresh fake root: $work/run (with nginx/), $work/proc, a stub nginx that records its arguments, a recording setpriv
fresh() {
    rm -rf "${work:?}/run" "${work:?}/proc" "${work:?}/bin" "${work:?}/log"
    mkdir -p "$work/run/nginx" "$work/proc" "$work/bin"
    : > "$work/log"
    printf '#!/bin/sh\necho "nginx $*" >> "%s/log"\n' "$work" > "$work/bin/nginx"
    printf '#!/bin/sh\necho "setpriv $*" >> "%s/log"\n' "$work" > "$work/bin/setpriv"
    chmod +x "$work/bin/nginx" "$work/bin/setpriv"
    : > "$work/run/nginx.sock"
    : > "$work/run/nginx-control.sock"
}

# proc <pid> <parent pid> <uid> <title>
proc() {
    mkdir -p "$work/proc/$1"
    printf '%s\0' "$4" > "$work/proc/$1/cmdline"
    printf 'Name:\tnginx\nUid:\t%s\t%s\t%s\t%s\n' "$3" "$3" "$3" "$3" > "$work/proc/$1/status"
    printf '%s (nginx) S %s 1 1 0\n' "$1" "$2" > "$work/proc/$1/stat"
}

# the wrapper in a subshell with the fake paths; kill is a function that records the signal and ends the fake process
# (a QUIT removes it from the fake /proc), id answers the uid the case runs as
run_wrapper() {
    (
        export NPMPRO_TEST_NGINX_RUN_DIR="$work/run" NPMPRO_TEST_NGINX_PROC_DIR="$work/proc" NPMPRO_TEST_NGINX_BIN="$work/bin/nginx" NPMPRO_TEST_NGINX_RUN_WAIT=1 NPMPRO_TEST_NETSTAT=true
        export PATH="$work/bin:$PATH"
        # shellcheck disable=SC2329
        id() { echo "$FAKE_UID"; }
        # shellcheck disable=SC2329
        kill() {
            echo "kill $*" >> "$work/log"
            if [ "${KILL_FAILS:-}" = "1" ] && [ "$FAKE_UID" = "0" ]; then return 1; fi
            [ "${KILL_IGNORED:-}" = "1" ] && [ "$1" = "-QUIT" ] && return 0
            rm -rf "${work:?}/proc/$2"
        }
        # shellcheck disable=SC1091
        . "$BIN/nginx-run.sh"
    )
}

# no pid file: both sockets go, nginx starts with the same arguments
fresh
FAKE_UID=0 run_wrapper
grep -q '^nginx -e stderr -l unix:/run/nginx-control.sock' "$work/log"
a=$?
[ ! -e "$work/run/nginx.sock" ] && [ ! -e "$work/run/nginx-control.sock" ]
# shellcheck disable=SC2319
check "no pid file: the sockets are removed and nginx starts" $((a + $?))

# a pid file naming a dead process is the same
fresh
echo 4242 > "$work/run/nginx/nginx.pid"
FAKE_UID=0 run_wrapper
[ ! -e "$work/run/nginx.sock" ] && [ ! -e "$work/run/nginx-control.sock" ]
# shellcheck disable=SC2319
check "stale pid file: the sockets are removed" $?

# a pid file that names a live process that is not a master (a reused pid) is stale too
fresh
echo 77 > "$work/run/nginx/nginx.pid"
proc 77 1 0 "sleep 1000"
FAKE_UID=0 run_wrapper
[ ! -e "$work/run/nginx.sock" ]
# shellcheck disable=SC2319
check "pid of an unrelated process: the sockets are removed" $?

# a live master: nothing is removed, nothing is signalled, nginx still gets started (nginx itself refuses a second one)
fresh
echo 100 > "$work/run/nginx/nginx.pid"
proc 100 1 0 "nginx: master process nginx -e stderr"
proc 101 100 101 "nginx: worker process"
FAKE_UID=0 run_wrapper
[ -e "$work/run/nginx.sock" ] && [ -e "$work/run/nginx-control.sock" ] && ! grep -q '^kill' "$work/log"
check "live master: sockets and workers stay" $?

# a worker whose parent is a live master is never signalled, even with a stale pid file
fresh
echo 4242 > "$work/run/nginx/nginx.pid"
proc 100 1 0 "nginx: master process nginx -e stderr"
proc 101 100 101 "nginx: worker process"
proc 102 1 101 "nginx: worker process"
FAKE_UID=0 run_wrapper
[ -d "$work/proc/101" ] && [ ! -d "$work/proc/102" ] && ! grep -q 'kill -QUIT 101' "$work/log"
check "a worker of a live master is left alone, the orphan is ended" $?

# the three uid cases: root with workers as 101, the PUID user, root with workers as root (missing capabilities)
fresh
proc 201 1 101 "nginx: worker process"
proc 202 1 101 "nginx: cache manager process"
FAKE_UID=0 run_wrapper
[ ! -d "$work/proc/201" ] && [ ! -d "$work/proc/202" ] && grep -q 'kill -QUIT 201' "$work/log" && ! grep -q '^setpriv' "$work/log"
check "root ends workers of uid 101 with a plain kill" $?

fresh
proc 201 1 101 "nginx: worker process"
KILL_FAILS=1 FAKE_UID=0 run_wrapper
grep -q 'setpriv --reuid 101 --regid 101 --clear-groups kill -QUIT 201' "$work/log"
check "root without CAP_KILL signals as uid 101" $?

fresh
proc 301 1 1000 "nginx: worker process"
FAKE_UID=1000 run_wrapper
[ ! -d "$work/proc/301" ] && ! grep -q '^setpriv' "$work/log"
check "the PUID user ends its own workers" $?

fresh
proc 401 1 0 "nginx: worker process"
FAKE_UID=0 run_wrapper
[ ! -d "$work/proc/401" ] && ! grep -q '^setpriv' "$work/log"
check "root ends workers that run as root" $?

# a worker that ignores QUIT gets KILL after the wait
fresh
proc 501 1 101 "nginx: worker process"
KILL_IGNORED=1 FAKE_UID=0 run_wrapper
grep -q 'kill -QUIT 501' "$work/log" && grep -q 'kill -KILL 501' "$work/log" && [ ! -d "$work/proc/501" ]
check "a worker that ignores QUIT is killed" $?

# other processes are never touched
fresh
proc 601 1 0 "node /app/index.js"
FAKE_UID=0 run_wrapper
[ -d "$work/proc/601" ] && ! grep -q '^kill' "$work/log"
check "other processes are not signalled" $?

# busy ports: a fake netstat prints the file $work/netstat; a background job empties it after a moment
fake_netstat() {
    printf '#!/bin/sh\ncat "%s/netstat" 2>/dev/null\n' "$work" > "$work/netstat.sh"
    chmod +x "$work/netstat.sh"
}

run_busy() {
    (
        export NPMPRO_TEST_NGINX_RUN_DIR="$work/run" NPMPRO_TEST_NGINX_PROC_DIR="$work/proc" NPMPRO_TEST_NGINX_BIN="$work/bin/nginx"
        unset HTTP_PORT HTTPS_PORT NPM_PORT DISABLE_HTTP DISABLE_H3_QUIC DISABLE_IPV6 IPV4_BINDING IPV6_BINDING NPM_IPV4_BINDING NPM_IPV6_BINDING
        # shellcheck disable=SC2163,SC2086
        [ -z "${BUSY_ENV:-}" ] || export $BUSY_ENV
        export NPMPRO_TEST_NETSTAT="${NETSTAT_CMD:-$work/netstat.sh}" NPMPRO_TEST_NGINX_POLL=0.2 NPMPRO_TEST_NGINX_REPEAT="${1:-60}"
        # shellcheck disable=SC1091
        . "$BIN/nginx-run.sh"
    ) 2> "$work/err"
}

fresh
fake_netstat
printf 'tcp        0      0 :::443                  :::*                    LISTEN      77/node\ntcp 0 0 0.0.0.0:3000 0.0.0.0:* LISTEN 5/x\n' > "$work/netstat"
(sleep 1; : > "$work/netstat") &
run_busy
grep -q '^nginx ' "$work/log" && [ "$(grep -c 'nginx-run: waiting for port 443/tcp, in use by node (pid 77)' "$work/err")" = "1" ]
check "a busy HTTPS port: waits, logs the holder once, then starts nginx" $?

fresh
printf 'tcp 0 0 0.0.0.0:3000 0.0.0.0:* LISTEN 5/x\ntcp 0 0 0.0.0.0:8080 0.0.0.0:* LISTEN 6/y\n' > "$work/netstat"
run_busy
grep -q '^nginx ' "$work/log" && [ ! -s "$work/err" ]
check "ports that are not nginx's do not block" $?

fresh
printf 'udp 0 0 0.0.0.0:443 0.0.0.0:* -\n' > "$work/netstat"
(sleep 1; : > "$work/netstat") &
run_busy
grep -q 'waiting for port 443/udp, in use by a process outside this container' "$work/err" && grep -q '^nginx ' "$work/log"
check "a busy udp HTTPS port (HTTP/3) from outside the container waits" $?

fresh
printf 'tcp 0 0 :::81 :::* LISTEN 9/some tool\n' > "$work/netstat"
(sleep 1; : > "$work/netstat") &
run_busy
grep -q 'waiting for port 81/tcp, in use by some tool (pid 9)' "$work/err"
check "the admin port counts" $?

fresh
printf 'tcp 0 0 0.0.0.0:80 0.0.0.0:* LISTEN 752/\n' > "$work/netstat"
(sleep 1; : > "$work/netstat") &
run_busy
grep -q 'waiting for port 80/tcp, in use by a process (pid 752)' "$work/err"
check "a holder without a name (a process that is ending) is still named by its pid" $?

fresh
printf 'tcp 0 0 :::80 :::* LISTEN 9/node\n' > "$work/netstat"
(sleep 2; : > "$work/netstat") &
run_busy 1
lines="$(grep -c 'waiting for port 80/tcp' "$work/err")"
[ "$lines" -ge 2 ]
check "the line repeats after the repeat window" $?

fresh
printf '#!/bin/sh\nexit 1\n' > "$work/failing-netstat.sh"
chmod +x "$work/failing-netstat.sh"
printf 'tcp 0 0 :::80 :::* LISTEN 9/node\n' > "$work/netstat"
NETSTAT_CMD="$work/failing-netstat.sh" run_busy
grep -q '^nginx ' "$work/log"
check "a failing netstat starts nginx at once" $?

fresh
NETSTAT_CMD="$work/missing-netstat" run_busy
grep -q '^nginx ' "$work/log"
check "a missing netstat starts nginx at once" $?

# one listener line, an env, and whether nginx starts at once (0) or waits (1 holder line in err)
busy_case() {
    fresh
    printf '%s\n' "$2" > "$work/netstat"
    BUSY_ENV="$3" run_busy
}

busy_case x 'tcp 0 0 :::80 :::* LISTEN 9/node' "DISABLE_HTTP=true"
grep -q '^nginx ' "$work/log" && [ ! -s "$work/err" ]
check "DISABLE_HTTP: a held HTTP port does not block" $?

busy_case x 'udp 0 0 0.0.0.0:443 0.0.0.0:* 9/node' "DISABLE_H3_QUIC=true"
grep -q '^nginx ' "$work/log" && [ ! -s "$work/err" ]
check "DISABLE_H3_QUIC: a held udp port does not block" $?

busy_case x 'tcp 0 0 0.0.0.0:443 0.0.0.0:* LISTEN 9/node' "HTTPS_PORT=8443"
grep -q '^nginx ' "$work/log" && [ ! -s "$work/err" ]
check "a custom HTTPS_PORT: port 443 does not block" $?

busy_case x 'tcp 0 0 10.0.0.1:80 0.0.0.0:* LISTEN 9/node' "IPV4_BINDING=192.168.1.5"
grep -q '^nginx ' "$work/log" && [ ! -s "$work/err" ]
check "a different v4 address on the same port does not block" $?

busy_case x 'tcp 0 0 127.0.0.1:81 0.0.0.0:* LISTEN 9/node' "NPM_IPV4_BINDING=192.168.1.5"
grep -q '^nginx ' "$work/log" && [ ! -s "$work/err" ]
check "a different admin address does not block" $?

# busybox netstat prints v6 sockets as tcp/udp with a v6 address, never tcp6
busy_case x 'tcp 0 0 ::1:80 :::* LISTEN 9/node' "DISABLE_IPV6=true"
grep -q '^nginx ' "$work/log" && [ ! -s "$work/err" ]
check "DISABLE_IPV6: a v6 holder on another address does not block" $?

busy_case x 'tcp 0 0 ::1:80 :::* LISTEN 9/node' "IPV6_BINDING=[2001:db8::5]"
grep -q '^nginx ' "$work/log" && [ ! -s "$work/err" ]
check "a different v6 address does not block" $?

fresh
printf 'tcp 0 0 :::80 :::* LISTEN 9/node\n' > "$work/netstat"
(sleep 1; : > "$work/netstat") &
run_busy
grep -q 'waiting for port 80/tcp, in use by node (pid 9)' "$work/err"
check "a wildcard v6 listener blocks the v6 binding" $?

fresh
printf 'tcp 0 0 :::80 :::* LISTEN 9/node\n' > "$work/netstat"
(sleep 1; : > "$work/netstat") &
BUSY_ENV="DISABLE_IPV6=true" run_busy
grep -q 'waiting for port 80/tcp, in use by node (pid 9)' "$work/err"
check "DISABLE_IPV6: a dual-stack v6 wildcard listener blocks the v4 binding" $?

fresh
printf 'tcp 0 0 ::1:81 :::* LISTEN 9/node\n' > "$work/netstat"
(sleep 1; : > "$work/netstat") &
BUSY_ENV="NPM_IPV4_BINDING=127.0.0.1 NPM_IPV6_BINDING=[::1]" run_busy
grep -q 'waiting for port 81/tcp, in use by node (pid 9)' "$work/err"
check "an equal v6 admin address blocks" $?

fresh
printf 'tcp 0 0 192.168.1.5:80 0.0.0.0:* LISTEN 9/node\n' > "$work/netstat"
(sleep 1; : > "$work/netstat") &
BUSY_ENV="IPV4_BINDING=192.168.1.5" run_busy
grep -q 'waiting for port 80/tcp, in use by node (pid 9)' "$work/err" && grep -q '^nginx ' "$work/log"
check "an equal address blocks" $?

fresh
printf 'tcp 0 0 0.0.0.0:80 0.0.0.0:* LISTEN 9/node\n' > "$work/netstat"
(sleep 1; : > "$work/netstat") &
BUSY_ENV="IPV4_BINDING=192.168.1.5" run_busy
grep -q 'waiting for port 80/tcp' "$work/err"
check "a wildcard listener blocks a specific binding" $?

fresh
printf 'tcp 0 0 192.168.1.5:80 0.0.0.0:* LISTEN 9/node\n' > "$work/netstat"
(sleep 1; : > "$work/netstat") &
run_busy
grep -q 'waiting for port 80/tcp' "$work/err"
check "a specific listener blocks the wildcard binding" $?

fresh
printf 'tcp 0 0 :::80 :::* LISTEN 9/node\n' > "$work/netstat"
echo 100 > "$work/run/nginx/nginx.pid"
proc 100 1 0 "nginx: master process nginx -e stderr"
run_busy
grep -q '^nginx ' "$work/log" && [ ! -s "$work/err" ]
check "a live master: no wait" $?

fresh
printf 'tcp 0 0 0.0.0.0:443 0.0.0.0:* LISTEN -\n' > "$work/netstat"
(sleep 1; : > "$work/netstat") &
run_busy
grep -q 'waiting for port 443/tcp, in use by a process outside this container' "$work/err"
check "a tcp holder outside the container is named" $?

# healthcheck: the master check
master_check() (
    export NPMPRO_TEST_HEALTHCHECK_SOURCE_ONLY=1 NPMPRO_TEST_HEALTHCHECK_PID_FILE="$work/run/nginx/nginx.pid" NPMPRO_TEST_HEALTHCHECK_PROC_DIR="$work/proc"
    # shellcheck disable=SC1091
    . "$BIN/healthcheck.sh"
    nginx_master_alive
)

fresh
master_check
fails=$?
[ "$fails" -ne 0 ]
check "healthcheck fails without a pid file" $?

echo 4242 > "$work/run/nginx/nginx.pid"
master_check
fails=$?
[ "$fails" -ne 0 ]
check "healthcheck fails when the pid file names a dead process" $?

echo 100 > "$work/run/nginx/nginx.pid"
proc 100 1 0 "nginx: master process nginx -e stderr"
master_check
check "healthcheck passes with a live master" $?

proc 100 1 0 "nginx: worker process"
master_check
fails=$?
[ "$fails" -ne 0 ]
check "healthcheck fails when the pid is not a master" $?

if [ "$failures" -ne 0 ]; then
    echo "$failures failed"
    exit 1
fi
