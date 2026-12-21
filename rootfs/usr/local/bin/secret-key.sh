#!/usr/bin/env sh
# secret-key.js (status, rotate, forget): gives the command the environment of the backend (backend-env.sh), then
# starts /app/secret-key.js.

bin="$(dirname "$(readlink -f "$0")")"
# shellcheck source=/dev/null
. "$bin/backend-env.sh"
backend_env_load "$bin" "secret-key.js" || exit 1

exec node /app/secret-key.js "$@"
