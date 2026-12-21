#!/usr/bin/env sh

# Docker runs this as root: it reads only the root-owned snapshot envs.sh writes, never /data, and calls only the
# system binaries
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 077

# a killed master leaves its pid file, and its workers can keep answering on the ports: the API then looks fine
# while nginx can not be restarted or reloaded
nginx_master_alive() {
    pid="$(cat "${NPMPRO_TEST_HEALTHCHECK_PID_FILE:-/run/nginx/nginx.pid}" 2> /dev/null)"
    case "$pid" in "" | *[!0-9]*) return 1 ;; esac
    case "$(cat "${NPMPRO_TEST_HEALTHCHECK_PROC_DIR:-/proc}/$pid/cmdline" 2> /dev/null | tr '\0' ' ')" in
        "nginx: master process"*) return 0 ;;
    esac
    return 1
}
[ "${NPMPRO_TEST_HEALTHCHECK_SOURCE_ONLY:-}" = "1" ] && return 0

GOA=false
PHP83=false
PHP84=false
PHP85=false
NPM_PORT=81
NPM_IPV4_BINDING=127.0.0.1
if [ -f /etc/npmpro/healthcheck.env ] && [ ! -L /etc/npmpro/healthcheck.env ]; then
    while IFS= read -r line; do
        case "$line" in
            GOA=true | GOA=false) GOA="${line#*=}" ;;
            PHP83=true | PHP83=false) PHP83="${line#*=}" ;;
            PHP84=true | PHP84=false) PHP84="${line#*=}" ;;
            PHP85=true | PHP85=false) PHP85="${line#*=}" ;;
            NPM_PORT=[0-9] | NPM_PORT=[0-9][0-9] | NPM_PORT=[0-9][0-9][0-9] | NPM_PORT=[0-9][0-9][0-9][0-9] | NPM_PORT=[0-9][0-9][0-9][0-9][0-9]) NPM_PORT="${line#*=}" ;;
            NPM_IPV4_BINDING=*)
                case "${line#*=}" in
                    "" | *[!0-9.]*) ;;
                    *) NPM_IPV4_BINDING="${line#*=}" ;;
                esac
                ;;
        esac
    done < /etc/npmpro/healthcheck.env
fi

# no request while the backend has not created its socket yet: nginx would log a crit line for it
if (if [ "$GOA" = "true" ]; then [ -f /tmp/goa/index.html ] && [ -S /run/goaccess.sock ]; fi && if [ "$PHP83" = true ]; then cgi-fcgi -bind -connect /run/php83.sock > /dev/null 2>&1; fi && if [ "$PHP84" = true ]; then cgi-fcgi -bind -connect /run/php84.sock > /dev/null 2>&1; fi && if [ "$PHP85" = true ]; then cgi-fcgi -bind -connect /run/php85.sock > /dev/null 2>&1; fi && [ -S /run/npmpro.sock ] && [ "$(curl -A "NPMpro/healthcheck" -sSk https://"$NPM_IPV4_BINDING":"$NPM_PORT"/api | jq --raw-output .status)" = "OK" ] && nginx_master_alive); then
	echo "OK"
	exit 0
else
	echo "NOT OK"
	exit 1
fi
