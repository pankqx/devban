#!/bin/bash
# Starts a throwaway headless GNOME Shell for testing Devban without touching
# your real session. Needs: gnome-shell, a system D-Bus, Mesa (llvmpipe is fine).
#
#   tools/headless-shell.sh            # Wayland, 1280x720
#   SIZE=1920x1080 tools/headless-shell.sh
#   MONITORS=2 tools/headless-shell.sh  # two virtual monitors
set -euo pipefail
SIZE=${SIZE:-1280x720}
MONITORS=${MONITORS:-1}
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/tmp/xdg-$(id -un)}
mkdir -p "$XDG_RUNTIME_DIR" && chmod 700 "$XDG_RUNTIME_DIR"
export XDG_SESSION_TYPE=wayland
export GSETTINGS_BACKEND=${GSETTINGS_BACKEND:-keyfile}
export LIBGL_ALWAYS_SOFTWARE=${LIBGL_ALWAYS_SOFTWARE:-1}
args=(--headless --wayland --no-x11)
for _ in $(seq 1 "$MONITORS"); do args+=(--virtual-monitor "$SIZE"); done
exec dbus-run-session -- gnome-shell "${args[@]}"
