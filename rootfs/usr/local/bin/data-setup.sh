#!/usr/bin/env sh
# The /data housekeeping of a start, run by start.sh as the PUID user when PUID is set (as root otherwise), so root
# never creates, copies or writes through files the PUID user can replace.

umask 022

php_setup() {
    mkdir -vp /data/php
    cp -vanT /etc/php"$1" /data/php/"$1"
    sed -i "s|#\?listen =.*|listen = /run/php$1.sock|" /data/php/"$1"/php-fpm.d/www.conf
    sed -i "s|;error_log =.*|error_log = /proc/self/fd/2|g" /data/php/"$1"/php-fpm.conf
    sed -i "s|include=.*|include=/data/php/$1/php-fpm.d/*.conf|g" /data/php/"$1"/php-fpm.conf
    # session upload progress off (CVE-2026-109618, CVE-2026-109619; defence in depth after the PHP fix). Written at
    # every start; the files in conf.d are read in name order after php.ini, so a later file there (for example
    # zz-local.ini) can turn it on again
    mkdir -p /data/php/"$1"/conf.d
    printf '%s\n' "; written by NPMpro at every start, a later file in this folder overrides it" "session.upload_progress.enabled = Off" > /data/php/"$1"/conf.d/00-npmpro.ini
    if [ "$PUID" != "0" ]; then
        # the pool runs as the user that starts php-fpm (the PUID user)
        sed -i "s|^;\?user =.*|;user = root|" /data/php/"$1"/php-fpm.d/www.conf
        sed -i "s|^;\?group =.*|;group = root|" /data/php/"$1"/php-fpm.d/www.conf
    else
        # started as root, the pool runs as nobody (also when the file was set up for PUID before)
        sed -i "s|^;\?user =.*|user = nobody|" /data/php/"$1"/php-fpm.d/www.conf
        sed -i "s|^;\?group =.*|group = nobody|" /data/php/"$1"/php-fpm.d/www.conf
        if [ -n "$NPMPRO_NGINX_WORKER_GID" ]; then
            # the unprivileged nginx workers (npmpro-worker) connect to the socket
            sed -i "s|^;\?listen.group =.*|listen.group = npmpro-worker|" /data/php/"$1"/php-fpm.d/www.conf
            sed -i "s|^;\?listen.mode =.*|listen.mode = 0660|" /data/php/"$1"/php-fpm.d/www.conf
        else
            # root workers: the socket of the running user (php-fpm's default)
            sed -i "s|^listen.group =.*|;listen.group = nobody|" /data/php/"$1"/php-fpm.d/www.conf
            sed -i "s|^listen.mode =.*|;listen.mode = 0660|" /data/php/"$1"/php-fpm.d/www.conf
        fi
    fi
}
if [ "$PHP83" = "true" ]; then php_setup 83; fi
if [ "$PHP84" = "true" ]; then php_setup 84; fi
if [ "$PHP85" = "true" ]; then php_setup 85; fi

mkdir -vp /data/public/avatar \
          /data/public/gravatar \
          /data/tls/certbot/renewal \
          /data/public/acme-challenge/.well-known/acme-challenge \
          /data/tls/custom \
          /data/tls/mtls \
          /data/tls/ech \
          /data/public/html \
          /data/public/pages/global \
          /data/access \
          /data/public/anubis \
          /data/crowdsec \
          /data/nginx/redirection_host \
          /data/nginx/proxy_host \
          /data/nginx/dead_host \
          /data/nginx/stream \
          /data/nginx/logs \
          /data/custom_nginx

mkdir -vp /data/backups/auto /data/backups/database
chmod 700 /data/backups /data/backups/auto /data/backups/database

# database copies that older versions kept in /data/npmpro/backups
if [ -d /data/npmpro/backups ]; then
    find /data/npmpro/backups -maxdepth 1 -type f -name "database-*.sqlite" -exec mv -vn {} /data/backups/database/ \;
    rmdir /data/npmpro/backups 2>/dev/null || true
fi


if [ -n "$(ls -A /data/nginx/custom 2> /dev/null)"  ]; then
    cp -van /data/nginx/custom/* /data/custom_nginx
fi
rm -vrf /data/nginx/custom

#tmp
if [ -n "$(ls -A /data/nginx_custom 2> /dev/null)"  ]; then
    cp -van /data/nginx_custom/* /data/custom_nginx
fi

#tmp
if [ -n "$(ls -A /data/etc 2> /dev/null)" ]; then
    cp -van /data/etc/* /data
    for crowdsec_conf in /data/npmpro/crowdsec.conf /data/crowdsec/crowdsec.conf; do
        if [ -s "$crowdsec_conf" ]; then
            sed -i "s|/data/etc|/data|g" "$crowdsec_conf"
        fi
    done
fi

#tmp
if [ -n "$(ls -A /data/npm 2> /dev/null)" ]; then
    cp -van /data/npm/* /data/npmpro
fi

#tmp
# copied, not moved: /data itself is root's, start.sh removes the old file afterwards
if [ -s /data/database.sqlite ] && [ ! -e /data/npmpro/database.sqlite ]; then
    cp -va /data/database.sqlite /data/npmpro/database.sqlite
fi


if [ -n "$(ls -A /data/nginx/default_www 2> /dev/null)" ]; then
    cp -van /data/nginx/default_www/* /data/public/html
fi
rm -vrf /data/nginx/default_www

if [ -n "$(ls -A /data/custom_ssl 2> /dev/null)" ]; then
    cp -van /data/custom_ssl/* /data/tls/custom
fi

for dir in /data/tls/custom/npm-*; do
    if [ -s "$dir/fullchain.pem" ] && { [ ! -s "$dir/cert.pem" ] || [ ! -s "$dir/chain.pem" ]; } then
        awk '/-----BEGIN CERTIFICATE-----/ { n++ } n == 1' "$dir/fullchain.pem" > "$dir/cert.pem"
        awk '/-----BEGIN CERTIFICATE-----/ { n++ } n > 1' "$dir/fullchain.pem" > "$dir/chain.pem"
    fi
done


#tmp move to mountpoint if block
find /data/tls/certbot/renewal -type f -name '*.conf' -exec sed -i "s|/etc/letsencrypt|/data/tls/certbot|g" {} \;
find /data/tls/certbot/renewal -type f -name '*.conf' -exec sed -i "s|/data/tls/certbot/credentials|/tmp/certbot-credentials|g" {} \;
# the folders the nginx workers serve live outside the root-only /data/tls and /data/npmpro
find /data/tls/certbot/renewal -type f -name '*.conf' -exec sed -i "s|/data/tls/certbot/acme-challenge|/data/public/acme-challenge|g" {} \;
# nginx-proxy-manager's webroot
find /data/tls/certbot/renewal -type f -name '*.conf' -exec sed -i "s|/data/letsencrypt-acme-challenge|/data/public/acme-challenge|g" {} \;
rm -rf /data/tls/certbot/acme-challenge
for kind in avatar gravatar; do
    if [ -d /data/npmpro/"$kind" ]; then
        cp -an /data/npmpro/"$kind"/. /data/public/"$kind"/ && rm -rf /data/npmpro/"$kind"
    fi
done
# the custom default page and the Anubis images (start.sh removes the old top-level folders, /data is root's)
for kind in html anubis; do
    if [ -d /data/"$kind" ]; then
        cp -an /data/"$kind"/. /data/public/"$kind"/
    fi
done
# the old plaintext credential files, removed once no renewal config points to them (the sed above moved them all)
if [ -d /data/tls/certbot/credentials ] && ! grep -rqs /data/tls/certbot/credentials /data/tls/certbot/renewal; then
    rm -rvf /data/tls/certbot/credentials
fi

if [ -d /data/tls/certbot/live ] && [ -d /data/tls/certbot/archive ]; then
  certs="$(mktemp)"
  find /data/tls/certbot/live ! -name "$(printf "*\n*")" -type f -name "*.pem" > "$certs"
  while IFS= read -r cert
  do
    ln -rsf "$(find /data/tls/certbot/archive/"$(echo "$cert" | sed "s|/data/tls/certbot/live/\(npm-[0-9]\+/.*\).pem|\1|g")"*.pem | sort -V | tail -n1)" "$cert"
  done < "$certs"
  rm -f "$certs"
fi

rm -vrf /data/tls/certbot/crs
rm -vrf /data/tls/certbot/keys
if [ -d /data/tls/certbot/live ] && [ -d /data/tls/certbot/archive ]; then
    certs_in_use="$(find /data/tls/certbot/live -type l -name "*.pem" -exec readlink -f {} \;)"
    archives="$(mktemp)"
    find /data/tls/certbot/archive ! -name "$(printf "*\n*")" -type f -name "*.pem" > "$archives"
    while IFS= read -r archive
    do
        if ! echo "$certs_in_use" | grep -q "$archive"; then
          rm -vf "$archive"
        fi
    done < "$archives"
    rm -f "$archives"
fi

# can be used to delete certificates which expired more than 16 weeks ago
#for cert in $(find /data/tls/certbot/live/npm-* -type d | sed "s|/data/tls/certbot/live/||g"); do
#    if ! openssl x509 -in "/data/tls/certbot/live/$cert/fullchain.pem" -checkend -9676800 >/dev/null; then
#        rm -rvf "/data/tls/certbot/live/$cert"
#        rm -rvf "/data/tls/certbot/live/$cert.der"
#        rm -rvf "/data/tls/certbot/archive/$cert"
#        rm -rvf "/data/tls/certbot/renewal/$cert.conf"
#    fi
#done

rm -vrf /data/nginx/default_host \
        /data/nginx/temp \
        /data/npmpro/keys.json

touch /data/tls/ech/nginx.conf \
      /data/tls/ech/cron.sh \
      /data/public/html/index.html \
      /data/public/anubis/happy.webp \
      /data/public/anubis/reject.webp \
      /data/public/anubis/pensive.webp \
      /data/custom_nginx/events.conf \
      /data/custom_nginx/http.conf \
      /data/custom_nginx/http_top.conf \
      /data/custom_nginx/root_top.conf \
      /data/custom_nginx/root.conf \
      /data/custom_nginx/server_http.conf \
      /data/custom_nginx/server_dead.conf \
      /data/custom_nginx/server_proxy.conf \
      /data/custom_nginx/php.conf \
      /data/custom_nginx/server_redirect.conf \
      /data/custom_nginx/stream.conf \
      /data/custom_nginx/stream_top.conf \
      /data/custom_nginx/server_stream.conf \
      /data/custom_nginx/server_stream_tcp.conf \
      /data/custom_nginx/server_stream_udp.conf


cp -a /etc/ban.html.original /data/crowdsec/ban.html.example

cp -a /etc/captcha.html.original /data/crowdsec/captcha.html.example

# crowdsec.conf is written by the backend from Settings, CrowdSec; an old copy of the example is removed
rm -f /data/crowdsec/crowdsec.conf.example


if [ "$DEFAULT_CERT_ID" = "0" ]; then
    export DEFAULT_CERT=/data/tls/dummycert.pem
    export DEFAULT_KEY=/data/tls/dummykey.pem
    echo "no DEFAULT_CERT_ID set, using dummycerts."
else
    if [ -d "/data/tls/certbot/live/npm-$DEFAULT_CERT_ID" ]; then
        if [ ! -s /data/tls/certbot/live/npm-"$DEFAULT_CERT_ID"/fullchain.pem ]; then
            echo "/data/tls/certbot/live/npm-$DEFAULT_CERT_ID/fullchain.pem does not exist"
            export DEFAULT_CERT=/data/tls/dummycert.pem
            export DEFAULT_KEY=/data/tls/dummykey.pem
            echo "using dummycerts."
        else
            export DEFAULT_CERT=/data/tls/certbot/live/npm-"$DEFAULT_CERT_ID"/fullchain.pem
            echo "DEFAULT_CERT set to /data/tls/certbot/live/npm-$DEFAULT_CERT_ID/fullchain.pem"
            if [ ! -s /data/tls/certbot/live/npm-"$DEFAULT_CERT_ID"/privkey.pem ]; then
                echo "/data/tls/certbot/live/npm-$DEFAULT_CERT_ID/privkey.pem does not exist"
                export DEFAULT_CERT=/data/tls/dummycert.pem
                export DEFAULT_KEY=/data/tls/dummykey.pem
                echo "using dummycerts."
            else
                export DEFAULT_KEY=/data/tls/certbot/live/npm-"$DEFAULT_CERT_ID"/privkey.pem
                echo "DEFAULT_KEY set to /data/tls/certbot/live/npm-$DEFAULT_CERT_ID/privkey.pem"
                if [ -s /data/tls/certbot/live/npm-"$DEFAULT_CERT_ID".der ] && [ "$ACME_OCSP_STAPLING" = "true" ]; then
                     export DEFAULT_STAPLING_FILE=/data/tls/certbot/live/npm-"$DEFAULT_CERT_ID".der
                     echo "DEFAULT_STAPLING_FILE set to /data/tls/certbot/live/npm-$DEFAULT_CERT_ID.der"
                fi
            fi
        fi
    elif [ -d "/data/tls/custom/npm-$DEFAULT_CERT_ID" ]; then
        if [ ! -s /data/tls/custom/npm-"$DEFAULT_CERT_ID"/fullchain.pem ]; then
            echo "/data/tls/custom/npm-$DEFAULT_CERT_ID/fullchain.pem does not exist"
            export DEFAULT_CERT=/data/tls/dummycert.pem
            export DEFAULT_KEY=/data/tls/dummykey.pem
            echo "using dummycerts."
        else
            export DEFAULT_CERT=/data/tls/custom/npm-"$DEFAULT_CERT_ID"/fullchain.pem
            echo "DEFAULT_CERT set to /data/tls/custom/npm-$DEFAULT_CERT_ID/fullchain.pem"
            if [ ! -s /data/tls/custom/npm-"$DEFAULT_CERT_ID"/privkey.pem ]; then
                echo "/data/tls/custom/npm-$DEFAULT_CERT_ID/privkey.pem does not exist"
                export DEFAULT_CERT=/data/tls/dummycert.pem
                export DEFAULT_KEY=/data/tls/dummykey.pem
                echo "using dummycerts."
            else
                export DEFAULT_KEY=/data/tls/custom/npm-"$DEFAULT_CERT_ID"/privkey.pem
                echo "DEFAULT_KEY set to /data/tls/custom/npm-$DEFAULT_CERT_ID/privkey.pem"
                if [ -s /data/tls/custom/npm-"$DEFAULT_CERT_ID".der ] && [ "$CUSTOM_OCSP_STAPLING" = "true" ]; then
                     export DEFAULT_STAPLING_FILE=/data/tls/custom/npm-"$DEFAULT_CERT_ID".der
                     echo "DEFAULT_STAPLING_FILE set to /data/tls/custom/npm-$DEFAULT_CERT_ID.der"
                fi
            fi
        fi
    else
        export DEFAULT_CERT=/data/tls/dummycert.pem
        export DEFAULT_KEY=/data/tls/dummykey.pem
        echo "cert with ID $DEFAULT_CERT_ID does not exist, using dummycerts."
    fi
fi

if { [ "$DEFAULT_CERT" = "/data/tls/dummycert.pem" ] && [ "$DEFAULT_KEY" != "/data/tls/dummykey.pem" ]; } || { [ "$DEFAULT_CERT" != "/data/tls/dummycert.pem" ] && [ "$DEFAULT_KEY" = "/data/tls/dummykey.pem" ]; }; then
    export DEFAULT_CERT=/data/tls/dummycert.pem
    export DEFAULT_KEY=/data/tls/dummykey.pem
    echo "something went wrong, using dummycerts."
fi

# the built-in certificate is always kept: the default certificate can be switched to it at runtime
if [ ! -s /data/tls/dummycert.pem ] || [ ! -s /data/tls/dummykey.pem ]; then
    rm -vrf /data/tls/dummycert.pem /data/tls/dummykey.pem
    openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:secp384r1 -x509 -days 365000 -nodes -subj "/" -sha512 -keyout /data/tls/dummykey.pem -out /data/tls/dummycert.pem
fi
if [ "$DEFAULT_CERT" = "/data/tls/dummycert.pem" ] || [ "$DEFAULT_KEY" = "/data/tls/dummykey.pem" ]; then
    unset DEFAULT_STAPLING_FILE
fi

# default certificate include of default.conf and npmpro.conf, the backend rewrites it from the runtime settings
mkdir -p /data/npmpro/nginx
{
    echo "ssl_certificate $DEFAULT_CERT;"
    echo "ssl_certificate_key $DEFAULT_KEY;"
    if [ -s "$DEFAULT_STAPLING_FILE" ]; then
        echo "ssl_stapling on;"
        echo "ssl_stapling_verify on;"
        echo "ssl_stapling_file $DEFAULT_STAPLING_FILE;"
        echo "ssl_certificate_compression off;"
    fi
} > /data/npmpro/nginx/default-cert.conf

if [ "$GOA" = "true" ]; then
    # older develop images save the statistics in /data/goaccess itself: copied once, so going back still works
    if [ ! -e /data/goaccess/data ]; then
        mkdir -vp /data/goaccess/data
        find /data/goaccess -maxdepth 1 -type f -name "*.db" -exec cp -vp {} /data/goaccess/data/ \;
    fi
    mkdir -vp /data/goaccess/geoip
fi

if [ -f /data/logrotate.state ] && [ ! -e /data/nginx/logs/logrotate.state ]; then cp -va /data/logrotate.state /data/nginx/logs/logrotate.state; fi

# nginx core and module settings (Settings > nginx): the backend writes these files on every save and start; here
# only when one is missing (first start, upgrade), so nginx starts with the modules the last apply loaded; resolver.conf
# (included by nginx.conf in http and stream) is written on its own when it is missing, as an upgrade lacks it
nginx-core-files.sh --if-missing /data/npmpro/nginx
# a mask kept from another CPU set must not name a CPU this container may not use (nginx would log an alert)
nginx-core-files.sh --trim-affinity /data/npmpro/nginx

# The CrowdSec includes of nginx.conf and of the admin UI, written by the backend from Settings, CrowdSec. Written here
# only when missing (first start, upgrade): a bouncer the old crowdsec.conf turned on stays on until the backend has
# imported that file, and the admin UI stays checked.
mkdir -p /data/npmpro/nginx
if [ ! -e /data/npmpro/nginx/crowdsec.conf ]; then
    if [ -f /data/crowdsec/crowdsec.conf ] && [ ! -L /data/crowdsec/crowdsec.conf ] && tr -d '\r' < /data/crowdsec/crowdsec.conf | grep -iq "^ENABLED *= *true *$"; then
        echo "include /usr/local/nginx/conf/crowdsec-bouncer.conf;" > /data/npmpro/nginx/crowdsec.conf
    else
        echo "# the CrowdSec bouncer is off (Settings, CrowdSec)" > /data/npmpro/nginx/crowdsec.conf
    fi
fi
if [ ! -e /data/npmpro/nginx/crowdsec-admin.conf ]; then
    echo "# the admin UI is checked by CrowdSec (Settings, CrowdSec)" > /data/npmpro/nginx/crowdsec-admin.conf
fi

# The visit time include of nginx.conf ($npmpro_visit_time), written by the backend from Settings, Landing pages.
# Written here only when missing (first start, upgrade): utc.
if [ ! -e /data/npmpro/nginx/landing-pages.conf ]; then
    cat > /data/npmpro/nginx/landing-pages.conf <<'EOF'
# the visit time of the built-in landing pages (Settings, Landing pages): utc, local or local-utc
map $host $npmpro_visit_time {
  default "utc";
}
EOF
fi

# The HTTP to HTTPS redirect include of nginx.conf ($npmpro_https_redirect_all), written by the backend from Settings,
# Network. Written here only when missing or empty (first start, upgrade, a full disk): off.
if [ ! -s /data/npmpro/nginx/https-redirect.conf ]; then
    cat > /data/npmpro/nginx/https-redirect.conf <<'EOF'
# redirect all HTTP to HTTPS (Settings, Network): off
map $npmpro_https_redirect $npmpro_https_redirect_all {
  default 0;
}
EOF
fi

# The GeoIP includes of nginx.conf (country rules of access lists): the backend rewrites both at start and on every
# change of Settings, GeoIP or the access lists; here only when missing (first start, upgrade): no database, so every
# country rule lets visitors pass.
if [ ! -e /data/npmpro/nginx/geoip.conf ]; then
    cat > /data/npmpro/nginx/geoip.conf <<'EOF'
# no usable GeoIP country database: country rules of access lists let every visitor pass (Settings, GeoIP)
geo $npmpro_geo_db {
  default 0;
}
EOF
fi
if [ ! -e /data/npmpro/nginx/geoip-lists.conf ]; then
    cat > /data/npmpro/nginx/geoip-lists.conf <<'EOF'
# the country rules of access lists (written by NPMpro from the access lists)
geo $npmpro_geo_private {
  default 0;
  127.0.0.0/8 1;
  10.0.0.0/8 1;
  172.16.0.0/12 1;
  192.168.0.0/16 1;
  169.254.0.0/16 1;
  100.64.0.0/10 1;
  ::1/128 1;
  fc00::/7 1;
  fe80::/10 1;
}
EOF
fi

# http access log, error log, stream access log and the TLS handshake log include: included by nginx.conf and the
# default servers, the backend rewrites them when the traffic statistics, Write log files or CrowdSec changes.
# log-includes.sh turns the files on for CrowdSec too, since it reads them.
mkdir -p /data/npmpro/nginx
if [ -f /data/npmpro/crowdsec.conf ]; then
    log-includes.sh /data/npmpro/nginx /data/npmpro/crowdsec.conf
else
    log-includes.sh /data/npmpro/nginx /data/crowdsec/crowdsec.conf
fi
if grep -q "^access_log /" /data/npmpro/nginx/access-log.conf; then
    if [ ! -L /data/nginx/access.log ] && [ ! -f /data/nginx/logs/access.log ] && ls /data/nginx/access.log* > /dev/null 2>&1; then mv -vn /data/nginx/access.log* /data/nginx/logs; fi
    touch /data/nginx/logs/access.log
    if [ ! -L /data/nginx/access.log ]; then rm -f /data/nginx/access.log; ln -rs /data/nginx/logs/access.log /data/nginx/access.log; fi
fi
if grep -q "^error_log /" /data/npmpro/nginx/error-log.conf; then
    if [ ! -L /data/nginx/stream.log ] && [ ! -f /data/nginx/logs/stream.log ] && ls /data/nginx/stream.log* > /dev/null 2>&1; then mv -vn /data/nginx/stream.log* /data/nginx/logs; fi
    if [ ! -L /data/nginx/error.log ] && [ ! -f /data/nginx/logs/error.log ] && ls /data/nginx/error.log* > /dev/null 2>&1; then mv -vn /data/nginx/error.log* /data/nginx/logs; fi

    touch /data/nginx/logs/stream.log \
          /data/nginx/logs/error.log

    if [ ! -L /data/nginx/stream.log ]; then rm -f /data/nginx/stream.log; ln -rs /data/nginx/logs/stream.log /data/nginx/stream.log; fi
    if [ ! -L /data/nginx/error.log ]; then rm -f /data/nginx/error.log; ln -rs /data/nginx/logs/error.log /data/nginx/error.log; fi
fi
if grep -q "^error_log /data/nginx/logs/tls.log " /data/npmpro/nginx/tls-log.conf; then
    touch /data/nginx/logs/tls.log
fi

# secrets live here: TLS keys, htpasswd files, the database and keys, logs, the CrowdSec API key and custom nginx
# snippets (often with tokens); 700/600 keeps them readable for nginx (the PUID user, or root's master), and start.sh
# opens /data/access to the npmpro-worker workers
find /data/tls \
     /data/access \
     /data/npmpro \
     /data/nginx/logs \
     /data/crowdsec \
     /data/custom_nginx \
     -type d \
     -not -perm 700 \
     -exec chmod 700 {} \;

find /data/tls \
     /data/access \
     /data/npmpro \
     /data/nginx/logs \
     /data/crowdsec \
     /data/custom_nginx \
     -type f \
     -not -perm 600 \
     -exec chmod 600 {} \;
