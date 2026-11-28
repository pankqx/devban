#!/usr/bin/env bash
# Installs Devban for the current user.
#
#   ./install.sh            install (or update) and check dependencies
#   ./install.sh --enable   also enable the extension
#
# After the first install, log out and back in once (Wayland can't reload
# GNOME Shell in place), then enable "Devban" in the Extensions app, or run:
#   gnome-extensions enable devban@pankqx.github.io
set -euo pipefail

UUID="devban@pankqx.github.io"
SRC="$(cd "$(dirname "$0")" && pwd)/extension"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"

bold() { printf '\033[1m%s\033[0m\n' "$*"; }
warn() { printf '\033[33m! %s\033[0m\n' "$*"; }
ok() { printf '\033[32m✓ %s\033[0m\n' "$*"; }

bold "Installing Devban → $DEST"
mkdir -p "$DEST"
# Copy fresh files without deleting anything else in DEST.
cp -r "$SRC"/. "$DEST"/
chmod +x "$DEST/renderer/renderer.js"
glib-compile-schemas "$DEST/schemas"
ok "files copied and settings schema compiled"

bold "Checking what the renderer needs"
missing=()
command -v gjs >/dev/null || missing+=(gjs)
has_typelib() { compgen -G "/usr/lib/*/girepository-1.0/$1.typelib" >/dev/null || compgen -G "/usr/lib/girepository-1.0/$1.typelib" >/dev/null; }
has_typelib Gtk-4.0 || missing+=(gir1.2-gtk-4.0)
has_typelib Adw-1 || missing+=(gir1.2-adw-1)
if ((${#missing[@]})); then
    warn "missing required packages: ${missing[*]}"
    echo "    sudo apt install ${missing[*]}"
else
    ok "gjs and GTK 4 are installed"
fi

# Optional extras: video playback and HTML wallpapers.
if compgen -G "/usr/lib/*/gtk-4.0/4.0.0/media/libmedia-gstreamer.so" >/dev/null; then
    ok "video playback (GTK GStreamer backend) is available"
else
    warn "for videos install: sudo apt install libgtk-4-media-gstreamer gstreamer1.0-libav gstreamer1.0-plugins-good"
fi
if has_typelib WebKit-6.0; then
    ok "HTML wallpapers (WebKitGTK 6.0) are available"
else
    warn "for HTML wallpapers install: sudo apt install gir1.2-webkit-6.0"
fi

if [[ "${1:-}" == "--enable" ]]; then
    if gnome-extensions enable "$UUID" 2>/dev/null; then
        ok "enabled"
    else
        warn "GNOME Shell hasn't seen the extension yet. Log out and back in, then run:"
        echo "    gnome-extensions enable $UUID"
    fi
fi

echo
bold "Done."
echo "First install? Log out and back in, then enable Devban in the Extensions app."
echo "Updating? Run: gnome-extensions disable $UUID && gnome-extensions enable $UUID"
echo "Settings: gnome-extensions prefs $UUID"
