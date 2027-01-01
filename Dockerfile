# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
FROM alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS nginx
SHELL ["/bin/ash", "-eo", "pipefail", "-c"]

ARG LUAJIT_INC=/usr/include/luajit-2.1
ARG LUAJIT_LIB=/usr/lib

ARG AWSLC_VER=99ba05918ab9a80159d7404f8aefc2c21fb668ed # v5.19.0

ARG NGINX_VER=e9b917e3736f8088f5e950cd118a9767760cb3b4 # release-1.31.11
ARG DTR_VER=1.31.11
ARG ORP_VER=1.31.11
ARG ZNP_VER=1.30.0

ARG NB_VER=3dd0596324054b7a601aa0cbeced70742886527a # master
ARG NUB_VER=099e28e2cb47d4dc49fe7b67b1535c403812093e # 1.1.1
ARG ZNM_VER=0d628a42e9af717afc81d75f600ff5b4836a5cb6 # 0.2.1
ARG NHUZFM_VER=ecbeec04a4f4aa09c4c505c345129d89fe02329d # 1.1.1
ARG NF_VER=70311f239ec1e88ff79c669d126d08532ddb8554 # v0.6.0
ARG HMNM_VER=e30b10e0bb1cfb042d76ba3a865410ff95d65660 # v0.42
ARG NDK_VER=bd44d16302273052d6005d7bdb55f74e23813de3 # v0.3.4
ARG LNM_VER=95ef1f5ebeaed5d9191efd56532b26169cdfb49f # v0.10.32rc9

ARG NJS_VER=d2dc8a98c2ada798a799b4c989f5bbd34a94db0f # 1.0.3
ARG NAL_VER=2e525b8d81cc7a5745ab2412f36383fb9f5bcb10 # v1.4.1
ARG VTS_VER=38b8612527ecb003ea15cefe934f302cf1a7c27e # v0.2.7
ARG NNTLM_VER=3da77b0cb30e517dfee01d7e7f7d649144d24051 # master


WORKDIR /src
COPY rootfs/usr/local/bin/git-clone-commit.sh /usr/local/bin/git-clone-commit.sh

RUN apk upgrade --no-cache -a && \
    apk add --no-cache git clang lld compiler-rt llvm-libunwind-dev libc++-dev linux-headers cmake ninja make pkgconf llvm file \
                       libatomic_ops-dev pcre2-dev luajit-dev zlib-ng-dev brotli-dev zstd-dev libxslt-dev openldap-dev quickjs-ng-dev libmaxminddb-dev clang-dev

RUN for f in $(apk info --no-cache -qL libgcc-static libstdc++-dev); do rm -v /"$f"; done && \
    echo "-fuse-ld=lld --rtlib=compiler-rt --unwindlib=libunwind -stdlib=libc++ -D_LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_EXTENSIVE" | tee /etc/clang*/*.cfg

ARG CC=clang
ARG CXX=clang++
ARG LD=ld.lld
ARG AR=llvm-ar

ARG FLAGS
ARG CFLAGS="$FLAGS -m64 -O3 -pipe -flto=full -ffunction-sections -fdata-sections -fno-math-errno -ffp-contract=fast -fstack-clash-protection -fstack-protector-strong -fzero-call-used-regs=used-gpr -fstrict-flex-arrays=3 -ftrivial-auto-var-init=zero -fno-delete-null-pointer-checks -fno-strict-overflow -fno-strict-aliasing -fno-semantic-interposition -fno-plt -U_FORTIFY_SOURCE -D_FORTIFY_SOURCE=3 -Wformat=2 -Werror=format-security"
ARG CXXFLAGS="$CFLAGS"
ARG LDFLAGS="-m64 -Wl,-s -Wl,-O2 -Wl,--lto-O3 -Wl,--icf=safe -Wl,--gc-sections -Wl,-z,noexecstack -Wl,-z,relro -Wl,-z,now -Wl,--sort-common -Wl,--as-needed -Wl,-z,pack-relative-relocs -Wl,--no-copy-dt-needed-entries"

RUN git config --global advice.detachedHead false && \
    git config --global init.defaultBranch main

COPY patches/aws-lc-tls13-cipher-preference.patch /src/
RUN git-clone-commit.sh https://github.com/aws/aws-lc "$AWSLC_VER" /src/aws-lc && \
    cd /src/aws-lc && \
    git apply /src/aws-lc-tls13-cipher-preference.patch && \
    cmake /src/aws-lc -G Ninja -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=ON -DDISABLE_GO=ON -DDISABLE_PERL=ON -DBUILD_TESTING=OFF && \
    ninja install

# the nginx and lua patches, applied by the next step
COPY patches/nginx-*.patch patches/lua-nginx-module-aws-lc.patch /src/
RUN git-clone-commit.sh https://github.com/nginx/nginx "$NGINX_VER" /src/nginx && \
    cd /src/nginx && \
    wget -q https://patch-diff.githubusercontent.com/raw/nginx/nginx/pull/689.patch -O /src/nginx/1.patch && \
    echo "73fdee62748f1624f87015a951a2480fd0d4fe566a81d92b852b51536d954b91  /src/nginx/1.patch" | sha256sum -c - && \
    git apply /src/nginx/1.patch && \
    wget -q https://patch-diff.githubusercontent.com/raw/nginx/nginx/pull/1333.patch -O /src/nginx/2.patch && \
    echo "01bf75b130b8f91075ec913a400a8debfab6da0ac609711c7d412ddbe59dd898  /src/nginx/2.patch" | sha256sum -c - && \
    git apply /src/nginx/2.patch && \
    wget -q https://raw.githubusercontent.com/nginx-modules/ngx_http_tls_dyn_size/master/nginx__dynamic_tls_records_"$DTR_VER"%2B.patch -O /src/nginx/3.patch && \
    echo "219ce451fa4562611ceb8d53841c5b49d5c259fac57998d7b2b7aaa2d2d8087d  /src/nginx/3.patch" | sha256sum -c - && \
    git apply /src/nginx/3.patch && \
    wget -q https://raw.githubusercontent.com/openresty/openresty/master/patches/nginx/"$ORP_VER"/nginx-"$ORP_VER"-resolver_conf_parsing.patch -O /src/nginx/4.patch && \
    echo "24d6a51349551e65c16709122307a12ce84274cbbaa224adfa5853aa367608b8  /src/nginx/4.patch" | sha256sum -c - && \
    git apply /src/nginx/4.patch && \
    wget -q https://raw.githubusercontent.com/zlib-ng/patches/master/nginx/"$ZNP_VER"-zlib-ng.patch -O /src/nginx/5.patch && \
    echo "bcd0f2fb9723fc1f251f94cead8d5160e767f7d4a04365331396a72a9ba54c6b  /src/nginx/5.patch" | sha256sum -c - && \
    git apply /src/nginx/5.patch && \
    wget -q https://raw.githubusercontent.com/openresty/openresty/master/patches/nginx/"$ORP_VER"/nginx-"$ORP_VER"-resolver_hosts.patch -O /src/nginx/6.patch && \
    echo "7a3e9ebe4fafaef0a90773ed093bed83c3e753af5983718b0aee50881c32151b  /src/nginx/6.patch" | sha256sum -c - && \
    git apply /src/nginx/6.patch && \
    sed -i "s|ngx_destroy_pool(r->hosts->pool);|r->hosts->pool->log = r->log; &|" /src/nginx/src/core/ngx_resolver.c && \
    wget -q https://raw.githubusercontent.com/openresty/openresty/master/patches/nginx/"$ORP_VER"/nginx-"$ORP_VER"-upstream_pipelining.patch -O /src/nginx/7.patch && \
    echo "f147c9724a0ad33084a3cb51acdafbd4dbd2c40ba5840af1684b7b9595b24ae2  /src/nginx/7.patch" | sha256sum -c - && \
    git apply /src/nginx/7.patch && \
    wget -q https://raw.githubusercontent.com/openresty/openresty/master/patches/nginx/"$ORP_VER"/nginx-"$ORP_VER"-reuseport_close_unused_fds.patch -O /src/nginx/8.patch && \
    echo "7f1c3eefcd841502515f529e3a0c0a17492e7e44ba5c47fc50ae6a3123d8937f  /src/nginx/8.patch" | sha256sum -c - && \
    git apply -C1 /src/nginx/8.patch && \
    git apply /src/nginx-footer.patch && \
    git apply /src/nginx-ip-sni.patch && \
    git apply /src/nginx-buffer-log.patch && \
    git apply /src/nginx-ech-boringssl-awslc.patch && \
    git apply /src/nginx-cert-compression-brotli.patch && \
    \
    git-clone-commit.sh https://github.com/HanadaLee/ngx_http_brotli_module "$NB_VER" /src/ngx_http_brotli_module && \
    git-clone-commit.sh https://github.com/HanadaLee/ngx_http_unbrotli_filter_module "$NUB_VER" /src/ngx_http_unbrotli_filter_module && \
    git-clone-commit.sh https://github.com/HanadaLee/ngx_http_zstd_module "$ZNM_VER" /src/zstd-nginx-module && \
    git-clone-commit.sh https://github.com/HanadaLee/ngx_http_unzstd_filter_module "$NHUZFM_VER" /src/ngx_http_unzstd_filter_module && \
    git-clone-commit.sh https://github.com/aperezdc/ngx-fancyindex "$NF_VER" /src/ngx-fancyindex && \
    cd /src/ngx-fancyindex && \
    wget -q https://patch-diff.githubusercontent.com/raw/aperezdc/ngx-fancyindex/pull/176.patch -O /src/ngx-fancyindex/1.patch && \
    echo "0b76992c0981e5beda1f158493d0334dcbdfe381348ea0eeeb09123bd9aaa4d3  /src/ngx-fancyindex/1.patch" | sha256sum -c - && \
    git apply /src/ngx-fancyindex/1.patch && \
    git-clone-commit.sh https://github.com/openresty/headers-more-nginx-module "$HMNM_VER" /src/headers-more-nginx-module && \
    git-clone-commit.sh https://github.com/vision5/ngx_devel_kit "$NDK_VER" /src/ngx_devel_kit && \
    git-clone-commit.sh https://github.com/openresty/lua-nginx-module "$LNM_VER" /src/lua-nginx-module && \
    cd /src/lua-nginx-module && \
    git apply /src/lua-nginx-module-aws-lc.patch && \
    \
    git-clone-commit.sh https://github.com/nginx/njs "$NJS_VER" /src/njs && \
    git-clone-commit.sh https://github.com/kvspb/nginx-auth-ldap "$NAL_VER" /src/nginx-auth-ldap && \
    git-clone-commit.sh https://github.com/vozlt/nginx-module-vts "$VTS_VER" /src/nginx-module-vts && \
    git-clone-commit.sh https://github.com/gabihodoroaga/nginx-ntlm-module "$NNTLM_VER" /src/nginx-ntlm-module

RUN cd /src/nginx && \
    /src/nginx/auto/configure \
    --build=NPMpro \
    --user=root \
    --group=root \
    --with-compat \
    --with-threads \
    --with-file-aio \
    --with-libatomic \
    --with-control-api \
    --with-pcre \
    --with-pcre-jit \
    --without-select_module \
    --without-poll_module \
    --with-stream \
    --with-stream_ssl_module \
    --with-stream_ssl_preread_module \
    --with-stream_realip_module \
    --with-stream_geoip_module \
    --with-http_v2_module \
    --with-http_v3_module \
    --with-http_ssl_module \
    --with-http_realip_module \
    --with-http_gunzip_module \
    --with-http_gzip_static_module \
    --with-http_sub_module \
    --with-http_json_module \
    --with-http_geoip_module \
    --with-http_addition_module \
    --with-http_stub_status_module \
    --with-http_auth_request_module \
    --add-module=/src/ngx_http_brotli_module \
    --add-module=/src/ngx_http_unbrotli_filter_module \
    --add-module=/src/zstd-nginx-module \
    --add-module=/src/ngx_http_unzstd_filter_module \
    --add-module=/src/ngx-fancyindex \
    --add-module=/src/headers-more-nginx-module \
    --add-module=/src/ngx_devel_kit \
    --add-module=/src/lua-nginx-module \
    --add-dynamic-module=/src/njs/nginx \
    --add-dynamic-module=/src/nginx-auth-ldap \
    --add-dynamic-module=/src/nginx-module-vts \
    --add-dynamic-module=/src/nginx-ntlm-module \
    --with-ld-opt="$LDFLAGS" && \
    \
    make -j "$(nproc)" install

RUN find /usr/local/nginx/modules -name "*.so" -exec llvm-strip -s {} \; && \
    llvm-strip -s /usr/local/nginx/sbin/nginx && \
    llvm-strip -s /usr/local/lib/libcrypto.so && \
    llvm-strip -s /usr/local/lib/libssl.so && \
    llvm-strip -s /usr/local/bin/bssl && \
    \
    find /usr/local/nginx/modules -name "*.so" -exec file {} \; && \
    file /usr/local/nginx/sbin/nginx && \
    file /usr/local/lib/libcrypto.so && \
    file /usr/local/lib/libssl.so && \
    file /usr/local/bin/bssl && \
    /usr/local/nginx/sbin/nginx -V


FROM --platform="$BUILDPLATFORM" alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS frontend
SHELL ["/bin/ash", "-eo", "pipefail", "-c"]
ARG NODE_ENV=production
ARG NODE_OPTIONS=--use-openssl-ca
WORKDIR /app
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml /app/
COPY frontend/patches /app/patches/
RUN apk upgrade --no-cache -a && \
    apk add --no-cache nodejs pnpm brotli && \
    pnpm install --frozen-lockfile && \
    find /app/node_modules -name "*.map" -delete
COPY frontend /app
RUN pnpm vite build && \
    find /app/dist -type f ! -name "*.jpg" ! -name "*.png" -print0 | xargs -r0 -P "$(nproc)" -n 1 brotli -q 11 -sf

FROM --platform=$BUILDPLATFORM alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS backend
SHELL ["/bin/ash", "-eo", "pipefail", "-c"]
ARG NODE_ENV=production
ARG NODE_OPTIONS=--use-openssl-ca
ARG TARGETARCH
WORKDIR /app
COPY backend/package.json backend/pnpm-lock.yaml backend/pnpm-workspace.yaml /app/
RUN apk upgrade --no-cache -a && \
    apk add --no-cache nodejs pnpm llvm file && \
    pnpm install --frozen-lockfile --prod && \
    find /app/node_modules -name "*.map" -delete && \
    find /app/node_modules -type f \( -name "*.d.ts" -o -name "*.d.mts" -o -name "*.d.cts" -o \( -iname "*.md" ! -iname "licen[cs]e*" \) \) -delete && \
    find /app/node_modules/.pnpm -maxdepth 1 -type d -name "@types+*" -exec rm -r {} + && \
    rm -vr /app/node_modules/better-sqlite3/deps/sqlite3 && \
    case "$TARGETARCH" in \
      amd64) keep="linuxmusl-x64.node" ;; \
      arm64) keep="linuxmusl-arm64.node" ;; \
      *) keep="linuxmusl-*.node" ;; \
    esac && \
    find /app/node_modules/better-sqlite3/prebuilds -name '*.node' ! -name "$keep" -delete && \
    find /app/node_modules -name "*.node" -type f -exec llvm-strip -s {} \; && \
    find /app/node_modules -name "*.node" -type f -exec file {} \;
COPY backend /app


FROM alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e
SHELL ["/bin/ash", "-eo", "pipefail", "-c"]
ENV NODE_ENV=production
ENV NODE_OPTIONS=--use-openssl-ca
ARG LRC_VER=f3fa980d5037915814e0037bfd52190f7fefa37b # v0.1.35rc4
ARG LRL_VER=3ff6300e68b73ba20e909c7d16bd839aef2e5a4b # v0.15
# rootfs/usr/local/share/lua/5.1/npmpro_pages.lua copies ban.apply and captcha.apply: compare them on an update
ARG LCSB_VER=26314ef0930c5128d75a914e318c1ec19729dc25 # main
ARG COF_VER=da93e0cec7fdb1a80f4972f75b3638763d012c0e # main
ARG NBF_VER=5cee8db2a505f2a253e24691399c828c043071fc # master
ARG LRH_VER=0.18.0-0 # lua-resty-http
ARG LRS_VER=0.09-0 # lua-resty-string
ARG LRO_VER=1.10.1-1 # lua-resty-openssl
# ISO week from CI: reruns the package step weekly. Without it the step reruns only when its inputs change.
ARG ALPINE_REFRESH=

# First, so an app change keeps this layer and an update downloads only the app layers
WORKDIR /app
RUN --mount=type=bind,source=rootfs/usr/local/bin/git-clone-commit.sh,target=/tmp/git-clone-commit.sh \
    --mount=type=bind,source=backend/certbot/requirements.txt,target=/tmp/certbot-requirements.txt \
    --mount=type=bind,source=patches/lua-cs-bouncer-appsec-request-id.patch,target=/tmp/lua-cs-bouncer-appsec-request-id.patch \
    --mount=type=bind,source=patches/lua-cs-bouncer-live-failure-cache.patch,target=/tmp/lua-cs-bouncer-live-failure-cache.patch \
    --mount=type=bind,source=patches/lua-cs-bouncer-appsec-client-headers.patch,target=/tmp/lua-cs-bouncer-appsec-client-headers.patch \
    --mount=type=bind,source=patches/lua-cs-bouncer-appsec-key-refused.patch,target=/tmp/lua-cs-bouncer-appsec-key-refused.patch \
    --mount=type=bind,source=patches/lua-cs-bouncer-bot-detection.patch,target=/tmp/lua-cs-bouncer-bot-detection.patch \
    --mount=type=bind,source=patches/lua-cs-bouncer-dot-segments.patch,target=/tmp/lua-cs-bouncer-dot-segments.patch \
    echo "Alpine packages of ${ALPINE_REFRESH:-any week}" && \
    apk upgrade --no-cache -a && \
    apk add --no-cache tzdata tini dinit llvm-libunwind libc++ \
                       pcre2 luajit zlib-ng brotli zstd lua5.1-cjson libxml2 libldap quickjs-ng-libs libmaxminddb-libs \
                       curl coreutils findutils grep jq openssl shadow su-exec util-linux-misc setpriv \
                       bash nano \
                       logrotate goaccess fcgi \
                       luarocks5.1 git make \
                       nodejs python3 && \
    \
    luarocks-5.1 install lua-resty-http "$LRH_VER" && \
    luarocks-5.1 install lua-resty-string "$LRS_VER" && \
    luarocks-5.1 install lua-resty-openssl "$LRO_VER" && \
    sed -i 's|^local legacy_nids = {}$|C.ERR_clear_error()\n&|' /usr/local/share/lua/5.1/resty/openssl/pkey.lua && \
    grep -q '^C.ERR_clear_error()$' /usr/local/share/lua/5.1/resty/openssl/pkey.lua && \
    \
    git config --global advice.detachedHead false && \
    git config --global init.defaultBranch main && \
    \
    sh /tmp/git-clone-commit.sh https://github.com/openresty/lua-resty-core "$LRC_VER" /src/lua-resty-core && \
    cd /src/lua-resty-core && \
    make -j "$(nproc)" install LUA_LIB_DIR=/usr/local/share/lua/5.1 && \
    \
    sh /tmp/git-clone-commit.sh https://github.com/openresty/lua-resty-lrucache "$LRL_VER" /src/lua-resty-lrucache && \
    cd /src/lua-resty-lrucache && \
    make -j "$(nproc)" install LUA_LIB_DIR=/usr/local/share/lua/5.1 && \
    \
    sh /tmp/git-clone-commit.sh https://github.com/crowdsecurity/lua-cs-bouncer "$LCSB_VER" /src/lua-cs-bouncer && \
    # npmpro_pages.lua mirrors ban.apply and captcha.apply of these two files: on a hash mismatch (new LCSB_VER) compare
    # them with the copy, then update the hashes
    printf "%s  %s\n" "46635660fbab6a53854a3d08f8384b5dbeaae08cffefadbcb48f10473b552e5e" /src/lua-cs-bouncer/lib/plugins/crowdsec/ban.lua "c9ed3881c7f58d75306840b86c6b24687faf341cdfce48293cbf7d39e713c370" /src/lua-cs-bouncer/lib/plugins/crowdsec/captcha.lua | sha256sum -c && \
    # the AppSec request carries the request's $request_id (patches/lua-cs-bouncer-appsec-request-id.patch): only the
    # request to the AppSec, never the upstream; git apply fails the build when upstream changes the file under it
    cd /src/lua-cs-bouncer && \
    git apply /tmp/lua-cs-bouncer-appsec-request-id.patch && \
    # live mode remembers a failed LAPI answer for CACHE_EXPIRATION seconds (Settings, CrowdSec: Cache answers for;
    # patches/lua-cs-bouncer-live-failure-cache.patch), so an unreachable LAPI delays a client once per period, not on
    # every request
    git apply /tmp/lua-cs-bouncer-live-failure-cache.patch && \
    # the AppSec request starts from the headers the client sent (patches/lua-cs-bouncer-appsec-client-headers.patch),
    # kept by crowdsec-bouncer.conf before nginx rewrites or removes them for the upstream
    git apply /tmp/lua-cs-bouncer-appsec-client-headers.patch && \
    # an AppSec 401 (key refused) lets the request pass only while the backend has confirmed the refusal with its LAPI
    # (/run/npmpro/crowdsec-key-refused); any other 401 keeps the failure action; one error line a minute
    # (patches/lua-cs-bouncer-appsec-key-refused.patch)
    git apply /tmp/lua-cs-bouncer-appsec-key-refused.patch && \
    # a proxy host or location with bot detection turned off tells CrowdSec so in a header of the AppSec request, and a
    # client-sent one is removed (patches/lua-cs-bouncer-bot-detection.patch)
    git apply /tmp/lua-cs-bouncer-bot-detection.patch && \
    # where the AppSec checks a request and the bot detection switch is not set, a path with a ".." segment gets a 400
    # (patches/lua-cs-bouncer-dot-segments.patch)
    git apply /tmp/lua-cs-bouncer-dot-segments.patch && \
    cd /app && \
    mv /src/lua-cs-bouncer/lib/* /usr/local/share/lua/5.1 && \
    mv /src/lua-cs-bouncer/templates/captcha.html /etc/captcha.html.original && \
    mv /src/lua-cs-bouncer/templates/ban.html /etc/ban.html.original && \
    \
    cd && \
    rm -vr /src /tmp/luarocks_local_cache-* && \
    apk del --no-cache luarocks5.1 git make && \
    \
    python3 -m venv /usr/local && \
    sed -i "s|include-system-site-packages = false|include-system-site-packages = true|" /usr/local/pyvenv.cfg && \
    pip install --no-cache-dir --require-hashes -r /tmp/certbot-requirements.txt && \
    mkdir -p /usr/local/share/npmpro && \
    pip freeze --all --exclude pip > /usr/local/share/npmpro/certbot-constraints.txt && \
    rm -r /usr/lib/python3.*/ensurepip && \
    \
    wget -q https://raw.githubusercontent.com/tomwassenberg/certbot-ocsp-fetcher/"$COF_VER"/certbot-ocsp-fetcher -O /usr/local/bin/certbot-ocsp-fetcher.sh && \
    echo "60148ed2ffef2f1354427d3e080400d008132f8e5fb014f721f5986f438dd621  /usr/local/bin/certbot-ocsp-fetcher.sh" | sha256sum -c - && \
    sed -i "s|/live||g" /usr/local/bin/certbot-ocsp-fetcher.sh && \
    \
    wget -q https://raw.githubusercontent.com/vasilevich/nginxbeautifier/"$NBF_VER"/index.js -O /usr/local/bin/nginxbeautifier && \
    echo "316349857e6de63d21bec1eee155819237d67b338be7c35514879ac8b00848fc  /usr/local/bin/nginxbeautifier" | sha256sum -c - && \
    wget -q https://raw.githubusercontent.com/vasilevich/nginxbeautifier/"$NBF_VER"/nginxbeautifier.js -O /usr/local/bin/nginxbeautifier.js && \
    echo "406f715ae944cc46ae31e79a1bc3ea758f91605621113b8a29f5332fe13f0a83  /usr/local/bin/nginxbeautifier.js" | sha256sum -c - && \
    sed -i "s|code.slice(0, startOfParanthesis - 1)|code.slice(0, startOfParanthesis)|g" /usr/local/bin/nginxbeautifier.js && \
    chmod +x /usr/local/bin/* && \
    \
    ln -s /usr/local/nginx/sbin/nginx /usr/local/bin/nginx && \
    ln -s /usr/local/bin/password-reset.sh /usr/local/bin/password-reset.js && \
    ln -s /usr/local/bin/secret-key.sh /usr/local/bin/secret-key.js && \
    ln -s /app/index.js /usr/local/bin/index.js && \
    \
    # busybox adds a klogd user whose group takes gid 101; klogd never runs here (dinit) and files under /data carry
    # gid 101 for the worker, so the worker keeps 101 and klogd goes
    if getent passwd klogd >/dev/null; then deluser klogd; fi && \
    if getent group klogd >/dev/null; then delgroup klogd; fi && \
    addgroup -S -g 101 npmpro-worker && \
    adduser -S -D -H -u 101 -G npmpro-worker -h /nonexistent -s /sbin/nologin npmpro-worker && \
    find / -xdev -perm /6000 -type f -exec chmod a-s {} +

COPY --from=nginx /usr/local/nginx                                                                         /usr/local/nginx
COPY --from=nginx /usr/local/bin/bssl                                                                      /usr/local/bin/bssl
COPY --from=nginx /usr/local/lib/libssl.so                                                                 /usr/local/lib/libssl.so
COPY --from=nginx /usr/local/lib/libcrypto.so                                                              /usr/local/lib/libcrypto.so
COPY --from=backend  /app      /app
COPY rootfs  /
COPY MIT.LICENSE /MIT.LICENSE
COPY SHADCN.LICENSE /SHADCN.LICENSE
COPY ZXCVBN.LICENSE /ZXCVBN.LICENSE
COPY LICENSE /LICENSE
COPY --from=frontend /app/dist /app/frontend

# CI passes the version (a plain build keeps 0.0.0); chmod covers a checkout without file modes
ARG VERSION
RUN rm /usr/local/bin/git-clone-commit.sh && \
    chmod +x /usr/local/bin/*.sh /app/index.js /app/password-reset.js /app/secret-key.js && \
    if [ -n "$VERSION" ]; then \
        jq --arg v "$VERSION" ".version = \$v" /app/package.json > /tmp/package.json && \
        mv /tmp/package.json /app/package.json; \
    fi

ENTRYPOINT ["tini", "--", "entrypoint.sh"]
# checked every 2 s while starting (Docker 25+, older engines keep the 30 s interval), then every 30 s
HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --start-interval=2s CMD ["healthcheck.sh"]

LABEL com.centurylinklabs.watchtower.monitor-only="true"
LABEL wud.watch="false"
LABEL wud.watch.digest="false"
