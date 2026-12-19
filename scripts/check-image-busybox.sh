#!/bin/sh
# Fail unless the image has busybox and busybox-binsh >= 1.38.0-r13.
# Usage: scripts/check-image-busybox.sh <image> <platform>
# Example: scripts/check-image-busybox.sh m365-lighthouse:amd64 linux/amd64
set -eu

image=${1:?image tag required}
platform=${2:?platform required}

docker run --rm -i --platform "$platform" --entrypoint sh "$image" -s <<'EOF'
set -eu
floor=1.38.0-r13
echo "platform=$(uname -m) alpine=$(cat /etc/alpine-release)"
echo "apk info -v busybox:"
apk info -v busybox
echo "apk info -v busybox-binsh:"
apk info -v busybox-binsh
echo "installed versions:"
apk info -v | grep -E '^busybox(-binsh)?-'
bb=$(apk list --installed busybox | awk '{ sub(/^busybox-/, "", $1); print $1; exit }')
binsh=$(apk list --installed busybox-binsh | awk '{ sub(/^busybox-binsh-/, "", $1); print $1; exit }')
echo "installed busybox=${bb} busybox-binsh=${binsh} floor=${floor}"
for ver in "$bb" "$binsh"; do
  cmp=$(apk version -t "$ver" "$floor")
  if [ "$cmp" != "=" ] && [ "$cmp" != ">" ]; then
    echo "busybox package ${ver} is below ${floor}" >&2
    exit 1
  fi
done
EOF
