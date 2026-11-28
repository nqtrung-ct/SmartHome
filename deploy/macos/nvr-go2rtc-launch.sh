#!/bin/sh
set -eu
docker="$HOME/.orbstack/bin/docker"
config="$HOME/Library/SmartHome/nvr-go2rtc.yml"
image=ghcr.io/blakeblackshear/frigate:0.18.2-standard-arm64
if ! "$docker" info >/dev/null 2>&1; then
  "$HOME/.orbstack/bin/orb" start >/dev/null 2>&1 || true
  exit 0
fi
[ -s "$config" ] || exit 1
state=$("$docker" inspect --format '{{.State.Running}}' smarthome-go2rtc 2>/dev/null || true)
case "$state" in
  true) exit 0 ;;
  false) exec "$docker" start smarthome-go2rtc ;;
esac
exec "$docker" run -d --name smarthome-go2rtc --restart unless-stopped --no-healthcheck \
  -p 1984:1984 -p 8555:8555/tcp -p 8555:8555/udp \
  --mount "type=bind,source=$config,target=/config/go2rtc.yaml,readonly" \
  --entrypoint /usr/local/go2rtc/bin/go2rtc "$image" -c /config/go2rtc.yaml
