#!/usr/bin/env sh
# Sourced by the commands run with docker exec (secret-key.sh, password-reset.sh): docker exec skips entrypoint.sh and
# envs.sh, so a command would not see the variables the backend sees. This gives it the same ones:
#   1. /data/.env, sourced as root (so it must be a file only root can change, the check of envs.sh);
#   2. NAME_FILE of every name in NPMPRO_SECRET_ENVS (the list of envs.sh, read from there) becomes NAME.
# backend_env_load BIN TOOL: BIN is this folder, TOOL the command's name for the message. NPMPRO_TEST_ROOT moves /data for the tests,
# as it does for the backend. Returns 1 after printing why.

backend_env_load() {
    bin="$1"
    tool="$2"
    data="${NPMPRO_TEST_ROOT:-}/data"
    env_file="$data/.env"

    if [ -L "$env_file" ] || { [ -e "$env_file" ] && [ ! -f "$env_file" ]; }; then
        echo "$env_file must be a regular file, not a link or a folder." >&2
        return 1
    fi
    if [ -s "$env_file" ]; then
        if [ "$(stat -c %u "$env_file")" != "$(id -u)" ] || [ "$(stat -c %h "$env_file")" != "1" ] || [ -n "$(find "$env_file" -perm /022)" ]; then
            echo "/data/.env must be owned by root, have one link and not be writable by group or others: it is read as root." >&2
            return 1
        fi
        set -a
        # shellcheck source=/dev/null
        . "$env_file"
        set +a
    fi

    NPMPRO_SECRET_ENVS="$(sed -n 's/^NPMPRO_SECRET_ENVS="\(.*\)"$/\1/p' "$bin/envs.sh")"
    # without the list no NAME_FILE would be read, and a command would act on another key than the backend's
    if [ -z "$NPMPRO_SECRET_ENVS" ]; then
        echo "$tool: the list of secret variables was not found in $bin/envs.sh" >&2
        return 1
    fi
    # shellcheck source=/dev/null
    . "$bin/secret-files.sh"
    # its refusals go to stderr, as the ones above
    secret_files_read "$data" "$NPMPRO_SECRET_ENVS" >&2
}
