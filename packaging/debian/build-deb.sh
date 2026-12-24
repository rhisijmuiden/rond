#!/usr/bin/env bash
# Builds rond_<version>_<arch>.deb from apps/rond/dist.
# Usage: packaging/debian/build-deb.sh <version> [outdir]
# The package bundles its own Node.js runtime so it only depends on base Debian 13 packages.
set -euo pipefail

VERSION="${1:?version, e.g. 1.0.0 or 1.1.0-test.5}"
OUT="${2:-build}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-test\.[0-9]+)?$ ]] || { echo "version must look like 1.0.0 or 1.1.0-test.5" >&2; exit 1; }
# Node 24 LTS. For another version, also change both checksums below: take them from SHASUMS256.txt.asc of that version,
# after "gpg --verify" with the keys of github.com/nodejs/release-keys.
NODE_VERSION=24.24.0
ARCH="${ARCH:-amd64}"
PKG=rond

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIST="$ROOT/apps/rond/dist"
[[ -f "$DIST/server.mjs" && -f "$DIST/web/index.html" ]] || { echo "Build Rond first (pnpm --filter @rond/app build)" >&2; exit 1; }

case "$ARCH" in
  amd64) NODE_ARCH=x64 NODE_SHA256=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17 ;;
  arm64) NODE_ARCH=arm64 NODE_SHA256=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31 ;;
  *) echo "unsupported arch $ARCH" >&2; exit 1 ;;
esac
DEB_VERSION="${VERSION/-/\~}"   # 1.1.0-test.5 -> 1.1.0~test.5 (sorts before 1.1.0)
STAGE="$(mktemp -d)"
chmod 0755 "$STAGE"
trap 'rm -rf "$STAGE"' EXIT

# Node.js runtime (cached, checksum verified at every build).
CACHE="$ROOT/build/.cache"
mkdir -p "$CACHE"
NODE_TGZ="$CACHE/node-v$NODE_VERSION-linux-$NODE_ARCH.tar.xz"
if [[ ! -f "$NODE_TGZ" ]]; then
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$NODE_ARCH.tar.xz" -o "$NODE_TGZ.tmp"
  mv "$NODE_TGZ.tmp" "$NODE_TGZ"
fi
echo "$NODE_SHA256  $NODE_TGZ" | sha256sum -c -

LIB="$STAGE/usr/lib/$PKG"
DOC="$STAGE/usr/share/doc/$PKG"
mkdir -p "$LIB" "$STAGE/DEBIAN" "$STAGE/usr/lib/systemd/system" "$STAGE/usr/sbin" "$DOC" "$STAGE/etc/sudoers.d"
tar -xJf "$NODE_TGZ" -C "$STAGE" --strip-components=2 "node-v$NODE_VERSION-linux-$NODE_ARCH/bin/node"
mv "$STAGE/node" "$LIB/node"
chmod 0755 "$LIB/node"
cp "$DIST/server.mjs" "$LIB/server.mjs"
cp -r "$DIST/web" "$LIB/web"
chmod -R u=rwX,go=rX "$LIB/web" "$LIB/server.mjs"
echo "$VERSION" > "$LIB/VERSION"
BRAND="$ROOT/branding/$(tr -d '[:space:]' < "$ROOT/branding/active-brand")"
if [[ -f "$BRAND/LICENSE.md" ]]; then cp "$BRAND/LICENSE.md" "$DOC/BRAND-LICENSE.md"; fi
{
  cat <<COPYRIGHT
Format: https://www.debian.org/doc/packaging-manuals/copyright-format/1.0/
Upstream-Name: Rond
Source: https://github.com/rhisijmuiden/rond

Files: *
Copyright: $(sed -n 's/^Copyright (c) //p' "$ROOT/LICENSE")
License: Expat
Comment: The name and logo in the web interface are not covered by this licence, see BRAND-LICENSE.md.

Files: usr/lib/$PKG/node
Copyright: Node.js contributors
License: Expat
Comment: Parts have other licences, see https://github.com/nodejs/node/blob/v$NODE_VERSION/LICENSE

License: Expat
COPYRIGHT
  sed -n '/^Permission is/,$p' "$ROOT/LICENSE" | sed 's/^$/./; s/^/ /'
} > "$DOC/copyright"

install -m 0755 "$ROOT/packaging/debian/apply-update" "$LIB/apply-update"
install -m 0755 "$ROOT/packaging/debian/$PKG-admin" "$STAGE/usr/sbin/$PKG-admin"
cp "$ROOT/packaging/debian/$PKG.service" "$STAGE/usr/lib/systemd/system/$PKG.service"
cat > "$STAGE/etc/sudoers.d/$PKG" <<SUDO
# Lets the $PKG service install an update it downloaded. apply-update checks the package itself.
$PKG ALL=(root) NOPASSWD: /usr/lib/$PKG/apply-update ^/var/lib/$PKG/updates/${PKG}_[0-9A-Za-z.]+_$ARCH[.]deb$
SUDO
chmod 0440 "$STAGE/etc/sudoers.d/$PKG"
for s in postinst prerm postrm; do install -m 0755 "$ROOT/packaging/debian/$s" "$STAGE/DEBIAN/$s"; done
echo "/etc/sudoers.d/$PKG" > "$STAGE/DEBIAN/conffiles"

SIZE_KB=$(du -sk "$STAGE" | cut -f1)
cat > "$STAGE/DEBIAN/control" <<CONTROL
Package: $PKG
Version: $DEB_VERSION
Architecture: $ARCH
Maintainer: Rond <noreply@users.noreply.github.com>
Installed-Size: $SIZE_KB
Depends: adduser, ca-certificates, curl, smbclient, sudo (>= 1.9.10), systemd
Section: web
Priority: optional
Homepage: https://github.com/rhisijmuiden/rond
Description: Rond - simple tickets, projects and ideas for teams
 Web application with Microsoft sign-in, for teams of volunteers. Listens on
 port 8080 (ROND_PORT in /etc/$PKG/env). Brings its own Node.js runtime.
CONTROL

mkdir -p "$OUT"
# GitHub release assets cannot contain "~", so the file name uses "." (the package version inside keeps "~").
FILE="$OUT/${PKG}_${VERSION//[-~]/.}_${ARCH}.deb"
dpkg-deb --root-owner-group -Zxz --build "$STAGE" "$FILE" >/dev/null
echo "$FILE"
