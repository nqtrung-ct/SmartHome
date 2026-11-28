#!/bin/sh
set -eu
docker="$HOME/.orbstack/bin/docker"
project=/Volumes/Data/immich
library=/Volumes/SHARE/Backup/Ti_Camera/Immich

if ! "$docker" info >/dev/null 2>&1; then
  "$HOME/.orbstack/bin/orb" start >/dev/null 2>&1 || true
fi
if ! mount | grep -q ' on /Volumes/Data ' || ! mount | grep -q ' on /Volumes/SHARE ' || \
   ! "$docker" info >/dev/null 2>&1; then
  echo "$(date): Immich volumes or Docker unavailable; will retry later."
  exit 0
fi

# Verify existing data through Docker, without creating missing bind sources.
if ! "$docker" run --rm \
  --mount "type=bind,source=$project/postgres-return-20261119,target=/db,readonly" \
  --mount "type=bind,source=$project/redis,target=/redis,readonly" \
  --mount "type=bind,source=$library,target=/photos,readonly" \
  docker.io/valkey/valkey:9 sh -c \
  'test -s /db/PG_VERSION && test -d /db/base && test -d /redis && test -f /photos/upload/.immich'; then
  echo "$(date): Immich storage unavailable; will retry later."
  exit 0
fi

status() {
  "$docker" inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$1" 2>/dev/null || true
}

db_before=$(status immich_postgres)
redis_before=$(status immich_redis)
cd "$project"
"$docker" compose up -d

for name in immich_postgres immich_redis immich_machine_learning; do
  if [ "$(status "$name")" = 'running unhealthy' ]; then
    echo "$(date): $name unhealthy; restarting."
    "$docker" restart "$name"
  fi
done

# Wait for the database and queue before reconnecting the server. If either
# fails to recover, leave it for the next scheduled check instead of looping.
ready=false
for attempt in $(seq 1 30); do
  if [ "$(status immich_postgres)" = 'running healthy' ] && \
     [ "$(status immich_redis)" = 'running healthy' ]; then
    ready=true
    break
  fi
  sleep 3
done
if [ "$ready" != true ]; then
  echo "$(date): Immich database or Redis is not healthy; will retry later."
  exit 1
fi

server=$(status immich_server)
if [ "$db_before" != 'running healthy' ] || [ "$redis_before" != 'running healthy' ] || \
   [ "$server" = 'running unhealthy' ]; then
  echo "$(date): Restarting Immich server after dependency recovery."
  "$docker" restart immich_server
fi
