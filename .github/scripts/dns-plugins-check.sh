#!/usr/bin/env sh
# Installs every DNS plugin of a running NPMpro container's backend/certbot/dns-plugins.json with the backend's own code
# (lib/certbot.js installPlugin: the pinned versions, the image's constraints, the check that certbot still starts) and
# checks that certbot then lists the plugin under its full_plugin_name. Each plugin gets a Python user folder of its
# own, so none sees the packages of another one, and the container's own packages stay as they are. Nothing may fail.
# Usage: dns-plugins-check.sh <container> [plugins at a time, default 6]   (needs docker; downloads about 1 GB)
set -u
if [ "$#" -lt 1 ]; then
    echo "usage: $0 <container> [plugins at a time]" >&2
    exit 2
fi
container="$1"
jobs="${2:-6}"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT

docker exec "$container" node -e '
    const plugins = require("/app/certbot/dns-plugins.json");
    for (const [key, plugin] of Object.entries(plugins)) console.log(key, plugin.full_plugin_name);
' > "$dir/list" || { echo "::error::cannot read the DNS plugins of $container" >&2; exit 1; }

# one file per plugin, $dir/<key>: empty when it works, else the reason
# shellcheck disable=SC2016 # the inner scripts expand their own arguments
CONTAINER="$container" OUT="$dir" xargs -P "$jobs" -L 1 sh -c '
    docker exec "$CONTAINER" sh -c '\''
        base="$(mktemp -d)"
        trap "rm -rf \"$base\"" EXIT
        export PIP_USER=1 PYTHONUSERBASE="$base" PIP_DISABLE_PIP_VERSION_CHECK=1
        node --input-type=module -e "
            const { installPlugin } = await import(\"/app/lib/certbot.js\");
            await installPlugin(process.argv[1]).catch((err) => {
                console.error(err.message);
                process.exit(1);
            });
            process.exit(0);
        " "$0" > /dev/null 2> "$base/out" || { echo "the install failed"; tail -n 5 "$base/out"; exit 0; }
        certbot plugins --config-dir "$base/c" --work-dir "$base/w" --logs-dir "$base/l" > "$base/out" 2>&1
        grep -qxF "* $1" "$base/out" || { echo "certbot does not list the plugin $1"; tail -n 3 "$base/out"; }
    '\'' "$0" "$1" > "$OUT/$0" 2>&1 || echo "the check of $0 did not run" >> "$OUT/$0"
' < "$dir/list"

failed=0
total=0
while read -r key _; do
    total=$((total + 1))
    if [ ! -e "$dir/$key" ] || [ -s "$dir/$key" ]; then
        echo "::error::$key does not work: $(tr '\n' ' ' < "$dir/$key" 2>/dev/null || echo "no result")"
        failed=$((failed + 1))
    fi
done < "$dir/list"
if [ "$total" -eq 0 ]; then
    echo "::error::$container lists no DNS plugin" >&2
    exit 1
fi
if [ "$failed" -gt 0 ]; then
    echo "$failed of $total DNS plugins do not work"
    exit 1
fi
echo "every DNS plugin installs and loads ($total checked)"
