#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
dest=${1:?Supply an absolute backup directory}
[[ "$dest" == /* ]]
mkdir -p "$dest"
archive=$(mktemp "$dest/shinka-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX.archive.gz")
docker compose exec -T mongo mongodump --db shinka --archive --gzip > "$archive"
gzip -t "$archive"
sha256sum "$archive" > "$archive.sha256"
printf '%s\n' "$archive"
