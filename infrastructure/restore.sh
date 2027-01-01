#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
archive=${1:?Supply the absolute archive path}
database=${2:-shinka_recovery}
[[ "$database" =~ ^shinka_recovery[a-zA-Z0-9_]*$ ]]
gzip -t "$archive"
expected=$(cut -d' ' -f1 "$archive.sha256")
[[ "$expected" == "$(sha256sum "$archive" | cut -d' ' -f1)" ]]
count=$(docker compose exec -T mongo mongosh --quiet "$database" --eval 'db.getCollectionNames().length')
[[ "$count" == "0" ]] || { echo 'Choose an empty recovery database.' >&2; exit 1; }
docker compose exec -T mongo mongorestore --stopOnError --archive --gzip --nsInclude='shinka.*' --nsFrom='shinka.*' --nsTo="$database.*" < "$archive"
