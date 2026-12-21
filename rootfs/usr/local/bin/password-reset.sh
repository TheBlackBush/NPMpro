#!/usr/bin/env sh
# password-reset.js USER_EMAIL [--disable-mfa]: the command must open the database the backend opens, so it gets the
# environment of the backend (backend-env.sh: the DB_* variables, their _FILE secrets, the instance key), then starts
# /app/password-reset.js.

bin="$(dirname "$(readlink -f "$0")")"
# shellcheck source=/dev/null
. "$bin/backend-env.sh"
backend_env_load "$bin" "password-reset.js" || exit 1

exec node /app/password-reset.js "$@"
