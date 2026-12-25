#!/usr/bin/env bash
# Tries a package on a machine like the real one: Debian 13 with systemd, as a container.
# Usage: packaging/test/try-package.sh <new.deb> [<old.deb> | --releases]
# With an old package: installs that one, puts something in it and updates, as the button in Rond does. Without: a new installation.
# --releases: all of it, over the newest release and over the newest one for production (needs gh).
# ROND_TRY_IMAGE: an image with systemd that is there already, for a network without the Debian archive.
set -euo pipefail

if [[ "${2:-}" == --releases ]]; then
  DIR="$(mktemp -d)"
  trap 'rm -rf "$DIR"' EXIT
  for TAG in $(gh release list --exclude-drafts --json tagName,isLatest --jq '[.[0], (.[] | select(.isLatest))] | map(.tagName // empty) | unique[]'); do
    gh release download "$TAG" --pattern "*_$(dpkg --print-architecture).deb" --dir "$DIR/$TAG"
    "$0" "$1" "$DIR/$TAG"/*.deb
  done
  "$0" "$1"
  exit
fi

NEW="$(realpath "${1:?the package to try}")"
OLD="${2:+$(realpath "$2")}"
NAME="rond-try-$$"
IMAGE="${ROND_TRY_IMAGE:-}"
machine() { docker exec -i "$NAME" "$@"; }
say() { echo "--- $*"; }
fail() {
  echo "FAILED: $*" >&2
  machine journalctl -u rond --no-pager -n 40 >&2 || true
  exit 1
}
# api <method> <path> [json]. Keeps the session, and stops at an error.
api() {
  machine curl -sS --fail-with-body -b /root/jar -c /root/jar -X "$1" ${3:+-H "content-type: application/json" -d "$3"} "http://127.0.0.1:8080$2" || fail "$1 $2"
}
is() { [[ "$2" == "$3" ]] || fail "$1: '$2' instead of '$3'"; }
version() { dpkg-deb -f "$1" Version; }

# The same command as in apply-update, so what works here works there.
install_package() {
  local file version
  file="/root/$(basename "$1")"
  version="$(version "$1")"
  say "Installing $version"
  docker cp -q "$1" "$NAME:$file"
  machine env DEBIAN_FRONTEND=noninteractive apt-get install -y --allow-downgrades -o DPkg::Lock::Timeout=300 \
    -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "$file" >/tmp/$NAME.log 2>&1 || { cat /tmp/$NAME.log >&2; fail "apt-get install"; }
  for _ in $(seq 60); do
    machine curl -sf http://127.0.0.1:8080/api/system/health >/dev/null && break
    sleep 0.5
  done
  is "version that runs" "$(api GET /api/system/health | jq -r .version | tr - '~')" "$version"
}

if [[ -z "$IMAGE" ]]; then
  IMAGE=rond-try
  docker build -q -t "$IMAGE" - <<'DOCKERFILE' >/dev/null
FROM debian:13
RUN apt-get update && apt-get install -y --no-install-recommends systemd systemd-sysv && systemctl mask systemd-logind.service getty.target
CMD ["/sbin/init"]
DOCKERFILE
fi
trap 'docker rm -f "$NAME" >/dev/null 2>&1; rm -f "/tmp/$NAME.log"' EXIT
docker run -d --name "$NAME" --privileged --cgroupns private --tmpfs /run --tmpfs /run/lock --tmpfs /tmp "$IMAGE" /sbin/init >/dev/null
for _ in $(seq 60); do
  [[ "$(machine systemctl is-system-running 2>/dev/null || true)" =~ ^(running|degraded)$ ]] && break
  sleep 0.5
done

install_package "${OLD:-$NEW}"
FIRST="$(machine cat /var/lib/rond/conf/initial-password)"
PASSWORD="$(openssl rand -hex 16)"
api POST /api/auth/login "$(jq -n --arg p "$FIRST" '{username: "admin", password: $p}')" >/dev/null
api PUT /api/auth/password "$(jq -n --arg c "$FIRST" --arg n "$PASSWORD" '{current: $c, next: $n}')" >/dev/null
api POST /api/users "$(jq -n --arg p "$PASSWORD" '{username: "kim", authProvider: "local", roles: ["fixer"], password: $p}')" >/dev/null
api PUT /api/settings/mail '{"host":"mail.example.com","fromAddress":"rond@example.com","auth":{"method":"password","username":"rond","password":"secret"}}' >/dev/null

if [[ -n "$OLD" ]]; then
  install_package "$NEW"
  say "Everything is still there"
  is "session" "$(api GET /api/auth/status | jq -r .user.username)" admin
  is "people" "$(api GET /api/users | jq -c '[.users[] | [.username, .roles[]]]')" '[["admin","admin"],["kim","fixer"]]'
  is "mail" "$(api GET /api/settings/mail | jq -c '[.host, .auth.password]')" '["mail.example.com","********"]'
fi
api POST /api/auth/login "$(jq -n --arg p "$PASSWORD" '{username: "kim", password: $p}')" >/dev/null

say "It works"
CATEGORY="$(api GET /api/categories | jq .categories[0].id)"
is "report" "$(api POST /api/tickets "$(jq -n --argjson c "$CATEGORY" '{categoryId: $c, title: "No sound", body: "Since this morning."}')" | jq .id)" 1
is "restarts" "$(machine systemctl show -p NRestarts --value rond)" 0
is "rights of the data" "$(machine stat -c '%U:%G %a' /var/lib/rond)" "rond:rond 750"
is "rights of the key" "$(machine stat -c '%U:%G %a' /var/lib/rond/conf/secret.key)" "rond:rond 600"
machine journalctl -u rond --no-pager -o cat | grep -E '"level":(50|60)' && fail "errors in the log"

say "Removing keeps the data, purging does not"
machine env DEBIAN_FRONTEND=noninteractive apt-get remove -y rond >/dev/null 2>&1
machine test -f /var/lib/rond/app.db || fail "the data is gone after removing"
machine env DEBIAN_FRONTEND=noninteractive apt-get purge -y rond >/dev/null 2>&1
machine sh -c '! ls -d /var/lib/rond /etc/rond /usr/lib/rond 2>/dev/null' || fail "something stays after purging"
echo "OK: $(version "$NEW")${OLD:+ over $(version "$OLD")}"
