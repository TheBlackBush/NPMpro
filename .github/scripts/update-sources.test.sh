#!/usr/bin/env sh
# The update scripts must stop on a failed or empty download and refuse a bad hash, each for its own reason.
# Run from the repository root.
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
cp -R Dockerfile rootfs .github "$dir"/
cd "$dir" || exit 1
before="$(sha256sum Dockerfile)"
: > empty

# case <base url> <message that must appear>
download_case() {
    if SOURCES_BASE_URL="$1" bash .github/scripts/update-sources.sh > /dev/null 2> err; then
        echo "FAIL: the run went on with base $1"
        exit 1
    fi
    if ! grep -q "$2" err; then
        echo "FAIL: base $1 stopped for another reason:"
        cat err
        exit 1
    fi
    if [ "$before" != "$(sha256sum Dockerfile)" ]; then
        echo "FAIL: Dockerfile changed with base $1"
        exit 1
    fi
}
# the fragment makes curl read the local file whatever URL follows it
download_case "file://$dir/missing/" "curl:"
download_case "file://$dir/empty#" "empty answer from"

# set_hash must refuse a hash that is empty, short or not hex, and leave the Dockerfile alone
for script in update-sources.sh renovate-post-upgrade.sh; do
    for bad in "" abc "$(printf 'z%.0s' $(seq 64))"; do
        if (
            eval "$(sed -n '/^set_hash()/,/^}/p' ".github/scripts/$script")"
            set_hash dynamic_tls_records "$bad"
        ) > /dev/null 2> err; then
            echo "FAIL: $script set_hash accepted '$bad'"
            exit 1
        fi
        if ! grep -q "bad hash" err || [ "$before" != "$(sha256sum Dockerfile)" ]; then
            echo "FAIL: $script set_hash did not refuse '$bad' cleanly"
            exit 1
        fi
    done
done

# A version or commit that came from upstream must be checked before sed uses it. The fake git builds the trees the
# script reads; FAKE_BAD names the one value that is not plain. A run with no bad value must get to the end.
cp Dockerfile Dockerfile.orig
mkdir fakebin
cat > fakebin/git << 'EOF'
#!/bin/sh
good_sha=0123456789abcdef0123456789abcdef01234567
if [ "$1" = ls-remote ]; then
    sha="$good_sha"
    [ "$FAKE_BAD" = nbf ] && sha='0123456789abcdef0123456789abcdef0123456;'
    printf '%s\trefs/heads/master\n' "$sha"
    exit 0
fi
dest="$6"
mkdir -p "$dest"
dtr=1.2.3 orp=1.2.3 znp=1.2.3
# a bad name starts with a digit, so it sorts below the nginx version and is the one picked
[ "$FAKE_BAD" = dtr ] && dtr='1.0;touch PWNED;'
[ "$FAKE_BAD" = orp ] && orp='1.0;touch PWNED|e#'
[ "$FAKE_BAD" = znp ] && znp='1.0;touch PWNED;'
# each tree also has a version above the Dockerfile's nginx, which must never be picked
case "$5" in
    *ngx_http_tls_dyn_size)
        for v in "$dtr" 999.0.0; do echo p > "$dest/nginx__dynamic_tls_records_$v+.patch"; done ;;
    *openresty/openresty)
        for v in "$orp" 999.0.0; do
            mkdir -p "$dest/patches/nginx/$v"
            for n in resolver_conf_parsing resolver_hosts upstream_pipelining reuseport_close_unused_fds; do
                echo p > "$dest/patches/nginx/$v/nginx-$v-$n.patch"
            done
        done ;;
    *zlib-ng/patches)
        mkdir -p "$dest/nginx"
        for v in "$znp" 999.0.0; do echo p > "$dest/nginx/$v-zlib-ng.patch"; done ;;
esac
EOF
chmod +x fakebin/git
printf '{"headers":["X-Test"]}\n' > ok.json
upstream_case() {
    rm -f PWNED
    if FAKE_BAD="$1" PATH="$dir/fakebin:$PATH" SOURCES_BASE_URL="file://$dir/ok.json#" \
        bash .github/scripts/update-sources.sh > /dev/null 2> err; then
        echo "FAIL: the run went on with a bad $1 value"
        exit 1
    fi
    if ! grep -q "$2" err || [ -e PWNED ]; then
        echo "FAIL: a bad $1 value was not refused cleanly:"
        cat err
        exit 1
    fi
}
# a bad dynamic_tls_records name keeps its "nginx__" prefix, sorts above nginx and is never picked
upstream_case dtr "no version found for dynamic_tls_records"
upstream_case orp "unexpected characters in the openresty-patches version"
upstream_case znp "unexpected characters in the zlib-ng-patch version"
upstream_case nbf "not 40 lowercase hex"
if ! FAKE_BAD=none PATH="$dir/fakebin:$PATH" SOURCES_BASE_URL="file://$dir/ok.json#" \
    bash .github/scripts/update-sources.sh > /dev/null 2> err; then
    echo "FAIL: a run with plain upstream values stopped:"
    cat err
    exit 1
fi
for arg in DTR_VER ORP_VER ZNP_VER; do
    if ! grep -q "^ARG $arg=1.2.3\$" Dockerfile; then
        echo "FAIL: $arg is not the newest version at or below nginx's: $(grep "^ARG $arg=" Dockerfile)"
        exit 1
    fi
done

# not_above picks the newest version that is not above nginx's, and nothing when every one is
eval "$(sed -n '/^not_above()/,/^}/p' .github/scripts/update-sources.sh)"
check_pick() {
    got="$(printf '%s\n' 1.29.2 1.31.11 1.31.9 1.30.0 | not_above "$1")"
    if [ "$got" != "$2" ]; then
        echo "FAIL: not_above $1 gave '$got', not '$2'"
        exit 1
    fi
}
check_pick 1.31.10 1.31.9
check_pick 1.31.11 1.31.11
check_pick 1.31.12 1.31.11
check_pick 1.29.1 ""

# nginx-patches touches only the patches that follow nginx: no download, so a missing base URL does not stop it
cp Dockerfile.orig Dockerfile
if ! FAKE_BAD=none PATH="$dir/fakebin:$PATH" SOURCES_BASE_URL="file://$dir/missing/" \
    bash .github/scripts/update-sources.sh nginx-patches > /dev/null 2> err; then
    echo "FAIL: nginx-patches stopped:"
    cat err
    exit 1
fi
# allowed: the three versions and the hashes of 3.patch to 8.patch (1 and 2 are upstream PRs, refreshed only in a full run)
changed="$(diff Dockerfile.orig Dockerfile | grep '^>' | grep -v -e '^> ARG \(DTR\|ORP\|ZNP\)_VER=1.2.3$' \
    -e '  /src/nginx/[3-8].patch" | sha256sum' || true)"
if [ -n "$changed" ] || ! grep -q '^ARG DTR_VER=1.2.3$' Dockerfile; then
    echo "FAIL: nginx-patches changed more than the nginx patches:"
    diff Dockerfile.orig Dockerfile
    exit 1
fi
cp Dockerfile.orig Dockerfile

# an unknown argument, and a nginx pin without its release comment, stop the run before anything changes
if bash .github/scripts/update-sources.sh other > /dev/null 2> err || ! grep -q usage err; then
    echo "FAIL: an unknown argument was not refused"
    exit 1
fi
sed -i 's|^\(ARG NGINX_VER=[0-9a-f]*\) #.*|\1|' Dockerfile
cp Dockerfile Dockerfile.norelease
if PATH="$dir/fakebin:$PATH" bash .github/scripts/update-sources.sh nginx-patches > /dev/null 2> err \
    || ! grep -q "no version found for nginx" err || ! cmp -s Dockerfile.norelease Dockerfile; then
    echo "FAIL: a nginx pin without its release was not refused cleanly:"
    cat err
    exit 1
fi

mv Dockerfile.orig Dockerfile

# renovate-post-upgrade.sh with a failing download keeps the hash line
mkdir bin
printf '#!/bin/sh\nexit 22\n' > bin/curl
chmod +x bin/curl
if PATH="$dir/bin:$PATH" sh .github/scripts/renovate-post-upgrade.sh tomwassenberg/certbot-ocsp-fetcher 0000 > /dev/null 2>&1; then
    echo "FAIL: renovate-post-upgrade.sh went on after a failed download"
    exit 1
fi
if [ "$before" != "$(sha256sum Dockerfile)" ]; then
    echo "FAIL: renovate-post-upgrade.sh changed the Dockerfile after a failed download"
    exit 1
fi
echo "update scripts: stop on a failed or empty download and refuse a bad hash"
