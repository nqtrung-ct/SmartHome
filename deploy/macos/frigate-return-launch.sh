#!/bin/sh
set -eu
project=/Volumes/Data/Projects/SmartHome
docker="$HOME/.orbstack/bin/docker"
compose="$project/deploy/macos/docker-compose.return.yml"

if ! "$docker" info >/dev/null 2>&1; then
  "$HOME/.orbstack/bin/orb" start >/dev/null 2>&1 || true
fi
if ! mount | grep -q ' on /Volumes/Data ' || ! mount | grep -q ' on /Volumes/Camera ' || \
   ! "$docker" info >/dev/null 2>&1; then
  echo "$(date): Volumes or Docker unavailable; will retry later."
  exit 0
fi

# Check both host and Docker views before allowing any container to start.
for file in /Volumes/Data/frigate-return/config/config.yml /Volumes/Data/frigate-return/db/frigate.db /Volumes/Camera/frigate/.smarthome-camera-volume; do
  if [ ! -s "$file" ]; then echo "$(date): Cannot read required file: $file"; fi
done
if [ ! -s /Volumes/Data/frigate-return/config/config.yml ] || \
   [ ! -s /Volumes/Data/frigate-return/db/frigate.db ] || \
   [ ! -s /Volumes/Camera/frigate/.smarthome-camera-volume ] || \
   ! "$docker" run --rm \
     --mount 'type=bind,source=/Volumes/Camera/frigate,target=/camera,readonly' \
     --mount 'type=bind,source=/Volumes/Data/frigate-return/config,target=/config,readonly' \
     --mount 'type=bind,source=/Volumes/Data/frigate-return/db,target=/db,readonly' \
     docker.io/valkey/valkey:9 sh -c \
     'test "$(cat /camera/.smarthome-camera-volume)" = SmartHome-Camera-20261118 && test -d /camera/media && test -s /config/config.yml && test -s /db/frigate.db'; then
  echo "$(date): Frigate storage unavailable; will retry later."
  exit 0
fi

"$docker" compose -f "$compose" up -d mosquitto
state=$("$docker" inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' smarthome-frigate 2>/dev/null || true)
case "$state" in
  'running unhealthy')
    echo "$(date): Frigate unhealthy; restarting."
    "$docker" restart smarthome-frigate
    ;;
  running*) ;;
  *)
    echo "$(date): Frigate is not running; starting."
    "$project/.venv/bin/python3" "$project/deploy/macos/update-frigate-ip.py"
    "$docker" compose -f "$compose" up -d frigate
    ;;
esac
