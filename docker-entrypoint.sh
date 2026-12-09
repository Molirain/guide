#!/bin/sh
set -eu

DATA_DIR="${DATA_DIR:-/app/data}"
PUID="${PUID:-10001}"
PGID="${PGID:-10001}"

# When started as root (standard Docker default), initialize and align ownership
# on mounted volumes, then drop privileges to non-root before executing focusguide.
if [ "$(id -u)" = "0" ]; then
    mkdir -p "$DATA_DIR" "$DATA_DIR/wallpapers" "$DATA_DIR/icons" "$DATA_DIR/cache"
    chown -R "${PUID}:${PGID}" "$DATA_DIR"
    exec su-exec "${PUID}:${PGID}" /app/focusguide "$@"
fi

# When explicitly launched with `--user <uid>:<gid>` or rootless Docker, run directly.
exec /app/focusguide "$@"
