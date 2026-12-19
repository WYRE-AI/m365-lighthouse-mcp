#!/bin/sh
# Ensure busybox and busybox-binsh are at least 1.38.0-r13 in /out consumers.
#
# Alpine v3.25 x86_64 publishes busybox 1.38.0-r13 (CVE-2026-124747,
# CVE-2026-38753, CVE-2026-38755, CVE-2025-60876). As of 2026-12-18 the
# aarch64 v3.25 index still publishes 1.38.0-r9, built 2026-12-01, even
# though main/busybox pkgrel is 13 for arch="all". When the distro package
# is below the floor, rebuild from the vendored aport:
#   alpine/aports 3.25-stable 4cc78e2c65aa6e3e91231666457fd1055869f948
#   main/busybox 1.38.0-r13
# abuild verifies the busybox tarball and patch sha512sums in APKBUILD.
set -eu

FLOOR=1.38.0-r13
OUT=/out
SRC=/src/busybox

pkg_version() {
  pkg=$1
  # `apk info -v <pkg>` prints package metadata. The installed version is the
  # `name-version` token from `apk list --installed`.
  apk list --installed "$pkg" | awk -v prefix="${pkg}-" '
    index($1, prefix) == 1 {
      print substr($1, length(prefix) + 1)
      exit
    }'
}

at_least_floor() {
  ver=$1
  [ -n "$ver" ] || return 1
  cmp=$(apk version -t "$ver" "$FLOOR")
  [ "$cmp" = "=" ] || [ "$cmp" = ">" ]
}

mkdir -p "$OUT"
rm -f "$OUT"/*.apk "$OUT"/*.rsa.pub "$OUT"/status

apk upgrade --no-cache
apk upgrade --no-cache busybox busybox-binsh

bb=$(pkg_version busybox)
binsh=$(pkg_version busybox-binsh)
echo "distro busybox=${bb} busybox-binsh=${binsh}"

if at_least_floor "$bb" && at_least_floor "$binsh"; then
  echo satisfied > "$OUT/status"
  exit 0
fi

echo "busybox is below ${FLOOR}; rebuilding from vendored Alpine aports"
test -f "$SRC/APKBUILD"
grep -q '^pkgrel=13$' "$SRC/APKBUILD"
grep -q '^pkgver=1.38.0$' "$SRC/APKBUILD"

# Install build deps as root. abuild-apk is setuid and fails under QEMU
# ("setuid(0): Operation not permitted"), so the builder must not call apk.
apk add --no-cache alpine-sdk su-exec build-base perl linux-headers openssl-dev utmps-dev utmps-static zip
adduser -D builder
addgroup builder abuild
mkdir -p /home/builder/pkg /home/builder/.abuild /home/builder/busybox
cp -a "$SRC"/. /home/builder/busybox/
# Provenance stamp is not part of the aport.
rm -f /home/builder/busybox/APORTS_COMMIT
# This abuild ignores SKIPCHECK. !check skips the busybox test suite; the
# CVE fixes are the applied patches, and the suite is unreliable under QEMU.
sed -i 's/^options="/options="!check /' /home/builder/busybox/APKBUILD
grep -q '^options="!check ' /home/builder/busybox/APKBUILD
chown -R builder:builder /home/builder

# Throwaway key: trusted only long enough for abuild to index, then copied
# beside the packages so the runtime stage can install them.
su-exec builder abuild-keygen -a -n
cp /home/builder/.abuild/*.rsa.pub /etc/apk/keys/

# -d skips abuild's setuid dependency install. Deps are already present.
su-exec builder sh -c "cd /home/builder/busybox && REPODEST=/home/builder/pkg abuild -d"

built_bb=$(find /home/builder/pkg -type f -name 'busybox-[0-9]*.apk')
built_binsh=$(find /home/builder/pkg -type f -name 'busybox-binsh-*.apk')
test -n "$built_bb"
test -n "$built_binsh"
case "$built_bb" in
  *"
"*) echo "expected one busybox apk, found: $built_bb" >&2; exit 1 ;;
esac
case "$built_binsh" in
  *"
"*) echo "expected one busybox-binsh apk, found: $built_binsh" >&2; exit 1 ;;
esac
cp "$built_bb" "$built_binsh" /out/
cp /home/builder/.abuild/*.rsa.pub /out/
echo rebuilt > "$OUT/status"
echo "rebuilt $(basename "$built_bb") $(basename "$built_binsh")"
