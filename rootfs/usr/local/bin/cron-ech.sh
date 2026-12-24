#!/usr/bin/env sh
# Rotates the ECH keys: run by cron, which reloads nginx after it, and by launch.sh before nginx starts ("start").

# While nginx runs, every key file nginx.conf names has to exist, since a reload can come at any time (a renewed
# certificate, a saved host). So ech.sh writes the new keys next to the live ones, and files are renamed or removed only
# while nginx.conf is empty, not during the hook, which can take long (DNS requests).
if [ -s /data/tls/ech/cron.sh ]; then
    rm -f /data/tls/ech/*-new.ech
    jq '.new = []' /data/tls/ech/config-ids.json > /data/tls/ech/config-ids.json.tmp && mv /data/tls/ech/config-ids.json.tmp /data/tls/ech/config-ids.json

    chmod +x /data/tls/ech/cron.sh
    /data/tls/ech/cron.sh

    : > /data/tls/ech/nginx.conf
    rotated=false
    # a key without a new one stays: it can still be the published one (the hook failed)
    for file in /data/tls/ech/*-new.ech; do
        [ -s "$file" ] || continue
        name="${file%-new.ech}"
        if [ -s "$name-current.ech" ]; then mv "$name-current.ech" "$name-previous.ech"; fi
        mv "$file" "$name-current.ech"
        rotated=true
    done
    if [ "$rotated" = "true" ]; then
        jq '{current: .new, previous: .current, new: []}' /data/tls/ech/config-ids.json > /data/tls/ech/config-ids.json.tmp && mv /data/tls/ech/config-ids.json.tmp /data/tls/ech/config-ids.json
    fi

    rm -f /data/tls/ech/nginx.conf.tmp
    for file in /data/tls/ech/*.ech; do
        [ -s "$file" ] && echo "ssl_ech_file $file;" >> /data/tls/ech/nginx.conf.tmp
    done
    if [ -e /data/tls/ech/nginx.conf.tmp ]; then mv /data/tls/ech/nginx.conf.tmp /data/tls/ech/nginx.conf; fi
elif [ -s /data/tls/ech/nginx.conf ]; then
    : > /data/tls/ech/nginx.conf
    rm -f /data/tls/ech/*.ech
    jq -n '{current: [], previous: [], new: []}' > /data/tls/ech/config-ids.json
else
    exit 0
fi

if [ "$1" != "start" ]; then
    curl -sSfL --out-null --unix-socket /run/nginx-control.sock -X PATCH http://localhost/1/control/config
fi
