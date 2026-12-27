#!/usr/bin/env sh
# nginx takes a map with a long key in the user's own http_top.conf and stream_top.conf. nginx fixes the size at the
# first map it reads, so those files cannot raise it themselves. Usage: custom-map-check.sh <container>
set -eu

docker exec -i "$1" sh <<'EOF'
key="$(printf 'a%.0s' $(seq 253))"
failed=0
check() {
    file="/data/custom_nginx/$1"
    if [ -s "$file" ]; then
        echo "$1 is not empty, not touched"
        failed=1
        return
    fi
    echo "map $2 \$long_key_check { default 0; $key 1; }" > "$file"
    if out="$(nginx -t 2>&1)"; then
        echo "$1: a long map key works"
    else
        echo "$1: nginx refuses a long map key"
        echo "$out"
        failed=1
    fi
    : > "$file"
}
check http_top.conf "\$host"
check stream_top.conf "\$ssl_preread_server_name"
exit "$failed"
EOF
