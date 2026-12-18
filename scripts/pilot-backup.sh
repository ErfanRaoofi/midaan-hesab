#!/usr/bin/env bash
# Read from this installation and write only an encrypted artifact. Never restores.
set -euo pipefail
umask 077
if [[ $# != 2 ]]; then
  printf 'Usage: %s <mounted-backup-directory> <age-recipients-file>\n' "$0" >&2
  exit 2
fi
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
dest="$(cd -- "$1" && pwd -P)"
recipients="$(realpath -- "$2")"
[[ -s "$recipients" && -r "$recipients" ]] || { echo 'Missing age recipients file' >&2; exit 2; }
command -v age >/dev/null
command -v docker >/dev/null
docker compose version >/dev/null
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
tmp="$(mktemp -- "$dest/.hojrehban-$stamp-XXXXXXXX")"
trap 'rm -f -- "$tmp"' EXIT
base="hojrehban-${tmp##*/.hojrehban-}.dump.age"
cd -- "$root"
docker compose -p hojrehban-pilot -f compose.pilot.yaml exec -T db pg_dump -U midaan -d midaan -Fc \
  --no-owner --no-acl --exclude-table-data=midaan_identity.session --exclude-table-data='*.session_token' \
 | age --recipients-file "$recipients" > "$tmp"
test -s "$tmp"
mv -T -- "$tmp" "$dest/$base"
(cd -- "$dest"; sha256sum -- "$base" > "$base.sha256"; sha256sum --check "$base.sha256")
printf '%s\n' "$dest/$base"
