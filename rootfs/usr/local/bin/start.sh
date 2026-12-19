#!/usr/bin/env sh
# Runs as root. With PUID set, root never runs, sources, chowns or writes through anything the PUID user can change:
# image code stays root-owned, the few runtime folders are recreated before they are handed over (without
# recursion), and the /data housekeeping (data-setup.sh) runs as the PUID user.
# A fatal setting prints the reason and sleeps (sleep inf) instead of exiting:
# a restart loop would repeat ACME requests and flood the log.

umask 022

if [ "$PUID" != "0" ]; then
    if [ -n "$(getent group "$PGID" 2>/dev/null)" ]; then
        :
    elif [ -n "$(getent group npmpro 2>/dev/null)" ]; then
        groupmod -g "$PGID" npmpro
    else
        groupadd -g "$PGID" npmpro
    fi

    if [ -n "$(getent passwd "$PUID" 2>/dev/null)" ]; then
        :
    elif [ -n "$(getent passwd npmpro 2>/dev/null)" ]; then
        usermod -u "$PUID" -g "$PGID" -G "" -d /tmp npmpro
    else
        useradd -u "$PUID" -g "$PGID" -M -d /tmp -s /sbin/nologin npmpro
    fi
fi

# runtime folders, recreated on every start so nothing a PUID process left there survives; root writes only into the
# fresh /run/npmpro before it is handed over
# nscd: musl asks /run/nscd/socket for users and groups missing from /etc/passwd and /etc/group
rm -rf /run/npmpro /run/nginx /run/dinitctl /run/nscd /var/run/nscd
find /run -maxdepth 1 -type s -delete
mkdir -p /run/npmpro /run/nginx
# the temp folders of a container that was restarted belong to the worker or PUID user and root has no DAC_OVERRIDE:
# the content of the folder and of each folder in it goes as its owner, the rm below then only removes empty folders
if [ -d /tmp/nginx ] && [ ! -L /tmp/nginx ]; then
    for nginx_tmp in /tmp/nginx /tmp/nginx/*; do
        { [ -d "$nginx_tmp" ] && [ ! -L "$nginx_tmp" ]; } || continue
        nginx_tmp_owner="$(stat -c "%u %g" "$nginx_tmp")"
        [ "$nginx_tmp_owner" != "0 0" ] || continue
        setpriv --reuid "${nginx_tmp_owner% *}" --regid "${nginx_tmp_owner#* }" --clear-groups find "$nginx_tmp" -mindepth 1 -delete
    done
fi
rm -rf /tmp/npmhome /tmp/goa /tmp/crontabs /tmp/certbot-log /tmp/certbot-work /tmp/certbot-credentials /tmp/certbot-python /tmp/nginx /tmp/env.sha512sum
mkdir -p /tmp/npmhome /tmp/goa /tmp/crontabs /tmp/certbot-log /tmp/certbot-work /tmp/certbot-credentials /tmp/certbot-python /tmp/nginx
# nginx opens its compiled-in error log (logs/error.log) before it reads nginx.conf
rm -rf /usr/local/nginx/logs /usr/local/nginx/client_body_temp /usr/local/nginx/proxy_temp /usr/local/nginx/fastcgi_temp /usr/local/nginx/uwsgi_temp /usr/local/nginx/scgi_temp
mkdir -p /usr/local/nginx/logs

# the live certbot config; the backend rewrites it when the certificate settings change (PUID can not write /etc)
cp /etc/certbot.ini /run/npmpro/certbot.ini
if [ "$ACME_KEY_TYPE" = "rsa" ]; then
    sed -i "s|key-type = ecdsa|key-type = rsa|g" /run/npmpro/certbot.ini
    if [ "$ACME_KEY_SIZE" != "4096" ]; then
        sed -i "s|rsa-key-size = .*|rsa-key-size = $ACME_KEY_SIZE|g" /run/npmpro/certbot.ini
    fi
else
    if [ "$ACME_KEY_SIZE" != "secp384r1" ]; then
        sed -i "s|elliptic-curve = .*|elliptic-curve = $ACME_KEY_SIZE|g" /run/npmpro/certbot.ini
    fi
fi
if [ "$ACME_SERVER_TLS_VERIFY" = "false" ]; then
    sed -i "s|no-verify-ssl = false|no-verify-ssl = true|g" /run/npmpro/certbot.ini
fi

# the live logrotate config; the backend rewrites it when the log rotations setting changes
cp /etc/logrotate /run/npmpro/logrotate
sed -i "s|rotate [0-9]\+|rotate $LOGROTATIONS|g" /run/npmpro/logrotate


# PHP from Alpine at every start (PHPxx), its extensions (PHPxx_APKS) and extra php- packages (PHP_APKS); the name
# check is from https://github.com/nextcloud/all-in-one/pull/1377/files
php_apks() { # $1: the prefix every name must have, $2: the list
    for apk in $(echo "$2" | tr " " "\n"); do
        if ! echo "$apk" | grep -q "^$1-.*$"; then
            echo "$apk is a non allowed value."
            echo "It needs to start with \"$1-\"."
            echo "It is set to \"$apk\"."
            sleep inf
        fi
        echo "Installing $apk via apk..."
        if ! apk add --no-cache "$apk" > /dev/null 2>&1; then
            echo "The apk \"$apk\" was not installed!"
        fi
    done
}

php_on=false
for v in 83 84 85; do
    [ "$(printenv "PHP$v")" = "true" ] || continue
    php_on=true
    apk add --no-cache "php$v-fpm"
    apks="$(printenv "PHP${v}_APKS")"
    if [ -n "$apks" ]; then
        php_apks "php$v" "$apks"
    fi
done
if [ "$php_on" = "true" ] && [ -n "$PHP_APKS" ]; then
    php_apks php "$PHP_APKS"
fi


# conf.d: start.sh edits it as root and the backend (as PUID) writes default.conf and ip_ranges.conf into it. Only
# single-link regular files are kept, and they go back to root for the edits.
find /usr/local/nginx/conf/conf.d -mindepth 1 \( ! -type f -o -links +1 \) -exec rm -rf {} +
chown -R 0:0 /usr/local/nginx/conf/conf.d

# As root, the nginx workers run as npmpro-worker (uid/gid 101) when the container has the capabilities for it:
# SETUID and SETGID (start the workers as another user) and CHOWN (give them read access). Without them the workers
# stay root, as before, and the log says what to add.
if [ "$PUID" = "0" ]; then
    capeff="$(awk '/^CapEff:/ {print $2}' /proc/self/status)"
    if [ $((0x$capeff & 0xC1)) -eq $((0xC1)) ]; then
        export NPMPRO_NGINX_WORKER_GID=101
    else
        echo "The nginx workers run as root: add the SETUID and CHOWN capabilities (cap_add in compose.yaml) to run them as the unprivileged npmpro-worker user."
    fi
fi

# /data itself stays root's (so the PUID user can not remove or swap .env or prerun); its top-level folders are
# created here and the old top-level leftovers are removed after data-setup.sh
chown 0:0 /data
chmod 755 /data
mkdir -p /data/npmpro /data/backups /data/tls /data/public /data/access /data/crowdsec /data/nginx /data/custom_nginx /data/php /data/goaccess

# Migration from nginx-proxy-manager: its /etc/letsencrypt (certbot's data, private keys only root may read) is copied
# as root, before /data is handed to PUID. The mount has to be removed afterwards, so the message only comes when
# every file was copied.
if mountpoint -q /etc/letsencrypt; then
    mkdir -p /data/tls/certbot
    if [ -n "$(ls -A /etc/letsencrypt 2> /dev/null)" ] && ! cp -van --no-preserve=ownership /etc/letsencrypt/. /data/tls/certbot/; then
        echo "Copying /etc/letsencrypt to /data/tls/certbot failed (see above). Keep the mount, fix the cause and restart the container."
        if find /etc/letsencrypt ! -user 0 -print -quit 2> /dev/null | grep -q . || [ "$(stat -c %u /etc/letsencrypt)" != "0" ]; then
            echo "The files belong to another user: set PUID and PGID to that user and add the FOWNER and DAC_OVERRIDE capabilities (cap_add in compose.yaml), see the migration page of the wiki."
        fi
        sleep inf
    fi
    echo "All certbot certs have been copied, please remove the /etc/letsencrypt mountpoint and redeploy to continue the migration!"
    sleep inf
fi

if [ "$PUID" != "0" ]; then
    # /data is its own filesystem; .env and prerun stay root's, and files with more than one link are skipped so a
    # hardlink can not hand over a root file. The runtime folders get only their own owner, never their contents.
    find /data -mindepth 1 \( -path /data/.env -o -path /data/prerun \) -prune -o \( -type d -o -links 1 \) \
         -not \( -uid "$PUID" -and -gid "$PGID" \) \
         -print0 \
         | xargs -r0 -P "$(($(nproc)*4))" -n 100 chown -h "$PUID:$PGID"
    chown "$PUID:$PGID" /run /run/npmpro /run/nginx /run/npmpro/certbot.ini /run/npmpro/logrotate \
          /tmp/npmhome /tmp/goa /tmp/crontabs /tmp/certbot-log /tmp/certbot-work /tmp/certbot-credentials /tmp/certbot-python /tmp/nginx \
          /usr/local/nginx/logs
    chown "$PUID:$PGID" /proc/self/fd/2
    su-exec "$PUID:$PGID" data-setup.sh
else
    find /data -not \( -uid 0 -and -gid 0 \) -print0 | xargs -r0 -P "$(($(nproc)*4))" -n 100 chown -h 0:0
    data-setup.sh
fi

# top-level leftovers of old versions, copied by data-setup.sh (rm does not follow links)
rm -rf /data/nginx_custom /data/etc /data/npm /data/custom_ssl /data/letsencrypt-acme-challenge /data/logs /data/keys.json
# moved into /data/public by data-setup.sh (copied, then removed here once the copy is there)
for kind in html anubis; do
    if [ -d /data/"$kind" ] && [ -d /data/public/"$kind" ]; then rm -rf /data/"$kind"; fi
done
if [ -f /data/database.sqlite ] && [ -s /data/npmpro/database.sqlite ] && cmp -s /data/database.sqlite /data/npmpro/database.sqlite; then
    rm -f /data/database.sqlite
fi
if [ -f /data/logrotate.state ] && [ -e /data/nginx/logs/logrotate.state ]; then
    rm -f /data/logrotate.state
fi


# the bouncer is switched by /data/npmpro/nginx/crowdsec.conf (Settings, CrowdSec); a copy of the old include in
# conf.d would load it a second time
rm -f /usr/local/nginx/conf/conf.d/crowdsec.conf

sed -i "s|#\?listen 0.0.0.0:81 |listen $NPM_IPV4_BINDING:$NPM_PORT |g" /usr/local/nginx/conf/conf.d/npmpro.conf

if [ "$DISABLE_IPV6" = "true" ]; then
    sed -i "s|ipv6=on;|ipv6=off;|g" /usr/local/nginx/conf/nginx.conf
    sed -i "s|#\?listen \[::\]:81 |#listen $NPM_IPV6_BINDING:$NPM_PORT |g" /usr/local/nginx/conf/conf.d/npmpro.conf
else
    sed -i "s|#\?listen \[::\]:81 |listen $NPM_IPV6_BINDING:$NPM_PORT |g" /usr/local/nginx/conf/conf.d/npmpro.conf
fi

if [ "$ENABLE_MPTCP" = "false" ]; then
    sed -i "s| multipath||g" /usr/local/nginx/conf/conf.d/npmpro.conf
fi

if [ "$LISTEN_PROXY_PROTOCOL_HTTP" = "true" ] || [ "$LISTEN_PROXY_PROTOCOL_HTTPS" = "true" ]; then
  sed -i "s|real_ip_header.*|real_ip_header proxy_protocol;|g" /usr/local/nginx/conf/nginx.conf
fi
if [ "$NGINX_QUIC_BPF" = "true" ]; then
  sed -i "s|quic_bpf.*|quic_bpf on;|g" /usr/local/nginx/conf/nginx.conf
fi
# CLEAR_CLIENT_HEADERS=false lets the client headers of client-headers.conf through (the forwarding headers nginx.conf
# rewrites stay rewritten); true puts the include back, also in a container that was started with false before.
# Only a line that has to change is written, and in place (cat to the same inode), so a bind-mounted nginx.conf works.
if [ "$CLEAR_CLIENT_HEADERS" = "false" ]; then
  cch_have="^[[:space:]]*include client-headers.conf;"
  cch_edit="s|^\([[:space:]]*\)include client-headers.conf;|\1#include client-headers.conf;|"
else
  cch_have="^[[:space:]]*#include client-headers.conf;"
  cch_edit="s|^\([[:space:]]*\)#include client-headers.conf;|\1include client-headers.conf;|"
fi
if grep -q "$cch_have" /usr/local/nginx/conf/nginx.conf; then
  cch_tmp="$(mktemp)"
  if ! { sed "$cch_edit" /usr/local/nginx/conf/nginx.conf > "$cch_tmp" && cat "$cch_tmp" > /usr/local/nginx/conf/nginx.conf; }; then
    echo "CLEAR_CLIENT_HEADERS could not be applied: /usr/local/nginx/conf/nginx.conf is not writable."
    sleep inf
  fi
  rm -f "$cch_tmp"
elif ! grep -q "^[[:space:]]*#\?include client-headers.conf;" /usr/local/nginx/conf/nginx.conf; then
  echo "CLEAR_CLIENT_HEADERS could not be applied: nginx.conf has no include client-headers.conf; line."
  sleep inf
fi
# end CLEAR_CLIENT_HEADERS

if [ "$PUID" != "0" ]; then
    chown "$PUID:$PGID" /usr/local/nginx/conf/conf.d
    find /usr/local/nginx/conf/conf.d -mindepth 1 -maxdepth 1 -type f -links 1 -exec chown "$PUID:$PGID" {} +

    # certbot DNS plugins: the image's Python (/usr/local) is root's, so pip installs them for the PUID user into a
    # folder recreated on every start; only the PUID user ever runs certbot
    export PIP_USER=1 PYTHONUSERBASE=/tmp/certbot-python
    # nginx and the backend (its nginx -t binds every listen socket) keep one capability through the switch, binding
    # ports below 1024 (with host networking the host's ip_unprivileged_port_start applies); the other services drop it
    # in their dinit commands. Only when the container may hold it (bit 10 of the bounding set); otherwise the switch
    # stays plain. HOME is set like su-exec did (the user's home from /etc/passwd), setpriv leaves the environment alone
    HOME="$(getent passwd "$PUID" | cut -d: -f6)"; export HOME="${HOME:-/}"
    if [ $(( (0x$(awk '/^CapBnd:/ {print $2}' /proc/self/status) >> 10) & 1 )) = 1 ]; then
        exec /bin/setpriv --reuid "$PUID" --regid "$PGID" --groups "$PGID" \
            --inh-caps=-all,+net_bind_service --ambient-caps=-all,+net_bind_service launch.sh
    fi
    echo "NET_BIND_SERVICE is not in the container's capabilities: with host networking nginx can not bind ports below 1024."
    exec /bin/setpriv --reuid "$PUID" --regid "$PGID" --groups "$PGID" launch.sh
else
    # The internet-facing workers run as npmpro-worker (uid/gid 101), the master stays root: it reads the TLS keys,
    # the configs and opens the logs before the workers start. The workers only get what they serve or check per
    # request; the database, keys, credentials and TLS private keys stay root-only (700/600).
    if [ -n "$NPMPRO_NGINX_WORKER_GID" ]; then
        sed -i "s|^#user;|user npmpro-worker npmpro-worker;|" /usr/local/nginx/conf/nginx.conf
        # nginx's temp folders, made here: root has no DAC_OVERRIDE, so it can not create them in a folder it gave away
        mkdir -p /tmp/nginx/client_body /tmp/nginx/proxy /tmp/nginx/fastcgi /tmp/nginx/uwsgi /tmp/nginx/scgi
        chown 101:101 /tmp/nginx /tmp/nginx/client_body /tmp/nginx/proxy /tmp/nginx/fastcgi /tmp/nginx/uwsgi /tmp/nginx/scgi
        # /data/public (ACME http challenges, avatars) and the htpasswd files; nothing in /data/tls or /data/npmpro
        for dir in /data/public/acme-challenge /data/access /data/public/avatar /data/public/gravatar /data/public/pages; do
            [ -d "$dir" ] || continue
            # -links 1 is for files only (a hard link could point outside); a folder has a link count above 1 on most
            # file systems, so with it the folders kept their group and the 750 locked the workers out
            find "$dir" -type d -exec chgrp -h 101 {} +
            find "$dir" -type f -links 1 -exec chgrp -h 101 {} +
            find "$dir" -type d -exec chmod 750 {} +
            find "$dir" -type f -links 1 -exec chmod 640 {} +
        done
    fi
    exec launch.sh
fi
