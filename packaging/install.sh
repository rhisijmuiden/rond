#!/usr/bin/env bash
# Rond installer for Debian 13. Run as root:
#   curl -fsSL https://raw.githubusercontent.com/rhisijmuiden/rond/main/packaging/install.sh -o install.sh
#   bash install.sh [--channel production|test] [--repo owner/name] [--file rond_<version>_<arch>.deb]
# --repo: install a fork; it is also where updates come from. --file: install a package you already downloaded.
set -euo pipefail

main() {
  local channel=production repo=rhisijmuiden/rond file=
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --channel) channel="${2:?--channel needs a value}"; shift 2 ;;
      --repo) repo="${2:?--repo needs a value}"; shift 2 ;;
      --file) file="${2:?--file needs a value}"; shift 2 ;;
      *) echo "unknown option $1" >&2; exit 1 ;;
    esac
  done
  case "$channel" in production | test) ;; *) echo "--channel must be production or test" >&2; exit 1 ;; esac
  [[ "$repo" =~ ^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9._-]+$ ]] || { echo "--repo must be owner/name" >&2; exit 1; }
  [[ $EUID -eq 0 ]] || { echo "run as root" >&2; exit 1; }
  # shellcheck disable=SC1091
  . /etc/os-release
  [[ "${VERSION_ID:-}" == "13" ]] || echo "warning: tested on Debian 13, this is ${PRETTY_NAME:-unknown}" >&2

  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq curl ca-certificates jq >/dev/null

  if [[ -n "$file" ]]; then
    apt-get install -y "$(realpath "$file")"
    return
  fi

  local arch releases release name tag
  arch=$(dpkg --print-architecture)
  releases=$(curl -fsSL -H "Accept: application/vnd.github+json" "https://api.github.com/repos/$repo/releases?per_page=50")
  release=$(newest_release "$channel" "$arch" <<<"$releases")
  [[ -n "$release" ]] || { echo "no $channel release found for $arch in $repo" >&2; exit 1; }
  read -r tag name <<<"$release"

  TMP=$(mktemp -d)
  trap 'rm -rf "$TMP"' EXIT
  chmod 0755 "$TMP"
  echo "Downloading $name ($tag)"
  curl -fsSL "https://github.com/$repo/releases/download/$tag/$name" -o "$TMP/$name"
  curl -fsSL "https://github.com/$repo/releases/download/$tag/SHA256SUMS" -o "$TMP/SHA256SUMS"
  (cd "$TMP" && grep -F "  $name" SHA256SUMS | sha256sum -c -)
  apt-get install -y "$TMP/$name"

  if [[ "$repo" != rhisijmuiden/rond ]] && ! grep -q '^ROND_UPDATE_REPOSITORY=' /etc/rond/env; then
    echo "ROND_UPDATE_REPOSITORY=$repo" >>/etc/rond/env
    systemctl restart rond.service
  fi
  echo "Next: sign in as admin and set up Microsoft sign-in (docs/install.md)."
}

# Prints "<tag> <package file>" of the newest release on a channel. Reads the GitHub release list, newest first.
newest_release() {
  jq -r --arg channel "$1" --arg arch "$2" '
    [ .[] | select(.draft | not) | select($channel == "test" or (.prerelease | not))
      | { tag: .tag_name, name: (.assets | map(.name) | map(select(test("^rond_[0-9A-Za-z.]+_" + $arch + "\\.deb$"))) | first) }
      | select(.name) | "\(.tag) \(.name)" ] | first // empty'
}

# Runs when executed or piped to bash, not when sourced.
if [[ "${BASH_SOURCE[0]:-$0}" == "$0" ]]; then main "$@"; fi
