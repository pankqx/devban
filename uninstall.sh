#!/usr/bin/env bash
# Removes Devban for the current user (settings are kept unless you pass --purge).
set -euo pipefail
UUID="devban@pankqx.github.io"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
gnome-extensions disable "$UUID" 2>/dev/null || true
rm -rf "$DEST"
if [[ "${1:-}" == "--purge" ]]; then
    dconf reset -f /org/gnome/shell/extensions/devban/ 2>/dev/null || true
fi
echo "Devban removed. Log out and back in to clear it from GNOME Shell completely."
