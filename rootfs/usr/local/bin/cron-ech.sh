#!/usr/bin/env sh
# Rotates the ECH keys: run by cron, which reloads nginx after it, and by launch.sh before nginx starts ("start").
# While nginx runs, every key file nginx.conf names has to exist, since a reload can come at any time (a renewed
# certificate, a saved host).

# the new keys ech.sh wrote become the current ones, the current ones the previous ones; a file is only ever replaced,
# never missing. A key without a new one stays: it can still be the published one (the script failed).
rotate() {
    rotated=false
    for file in /data/tls/ech/*-new.ech; do
        [ -s "$file" ] || continue
        name="${file%-new.ech}"
        if [ -s "$name-current.ech" ]; then
            cp -p "$name-current.ech" "$name-previous.tmp" && mv "$name-previous.tmp" "$name-previous.ech"
        fi
        mv "$file" "$name-current.ech"
        rotated=true
    done
    if [ "$rotated" = "true" ]; then
        # the last 32 ids stay known, so a new key rarely takes the one of a key that is still in use
        jq '{current: .new, previous: ((.current + .previous)[0:32]), new: []}' /data/tls/ech/config-ids.json > /data/tls/ech/config-ids.json.tmp && mv /data/tls/ech/config-ids.json.tmp /data/tls/ech/config-ids.json
    fi
}

reload() {
    if [ "$1" != "start" ]; then
        curl -sSfL --out-null --unix-socket /run/nginx-control.sock -X PATCH http://localhost/1/control/config
    fi
}

if [ -s /data/tls/ech/cron.sh ]; then
    # keys of a run that was interrupted: the script can have published them already
    rotate

    chmod +x /data/tls/ech/cron.sh
    /data/tls/ech/cron.sh
    rotate

    : > /data/tls/ech/nginx.conf.tmp
    for file in /data/tls/ech/*.ech; do
        [ -s "$file" ] && echo "ssl_ech_file $file;" >> /data/tls/ech/nginx.conf.tmp
    done
    mv /data/tls/ech/nginx.conf.tmp /data/tls/ech/nginx.conf
    reload "$1"
elif [ -s /data/tls/ech/nginx.conf ]; then
    # ECH is turned off: the files go after nginx no longer uses them
    : > /data/tls/ech/nginx.conf
    reload "$1"
    rm -f /data/tls/ech/*.ech
    jq -n '{current: [], previous: [], new: []}' > /data/tls/ech/config-ids.json
fi
