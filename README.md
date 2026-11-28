# Devban

**Live wallpapers for Ubuntu and GNOME.** Play a video, an animated scene or any HTML page as your desktop background: under your windows, in the overview and while switching workspaces. Works on Wayland and X11.

![Aurora scene behind a window](docs/scene.jpg)

GNOME has no live wallpaper support of its own. Devban adds it with a GNOME Shell extension and a small GTK 4 renderer, and it pauses itself whenever the wallpaper is hidden, so it costs nothing while you work in full-size windows.

| HTML wallpaper (clock sample) | Overview |
| --- | --- |
| ![Clock sample](docs/clock.jpg) | ![Overview](docs/overview.jpg) |

## Features

- **Three kinds of wallpaper**
  - **Animated scenes**: Aurora, Ember and Tide, drawn on the GPU with no files needed
  - **Videos**: any video GStreamer can play, looped and muted by default
  - **HTML pages**: a local `.html` file or a URL, rendered by WebKitGTK. Two samples are included: *Ink flow* and *Clock*.
- **Behaves like a real wallpaper.** It sits under every window and desktop icon, clicks go straight through, and it never appears in the dock, Alt+Tab or the overview window list.
- **Saves power.** It pauses automatically when a maximized or fullscreen window covers every screen, and optionally on battery. You can also pause it by hand from the top bar.
- **Multi-monitor**: one renderer window per monitor, each sized to its screen.
- **Settings window** and **top bar menu** for switching wallpapers on the fly.

## Install

Requirements: Ubuntu 24.04 or newer (GNOME Shell 45–50).

```bash
git clone https://github.com/pankqx/devban.git
cd devban
./install.sh
```

The script copies the extension to `~/.local/share/gnome-shell/extensions/`, compiles its settings schema and tells you about any missing packages. Then:

1. **Log out and back in.** GNOME Shell on Wayland only discovers new extensions at login.
2. Enable it with `gnome-extensions enable devban@pankqx.github.io`, or flip the switch in the Extensions app.

You'll see the Aurora scene right away. Use the top bar icon or `gnome-extensions prefs devban@pankqx.github.io` to change it.

### Packages

| For | Packages |
| --- | --- |
| Devban itself | `gjs gir1.2-gtk-4.0 gir1.2-adw-1` (already on a standard Ubuntu desktop) |
| Videos | `libgtk-4-media-gstreamer gstreamer1.0-plugins-good gstreamer1.0-libav` |
| HTML pages | `gir1.2-webkit-6.0` |

```bash
sudo apt install libgtk-4-media-gstreamer gstreamer1.0-plugins-good gstreamer1.0-libav gir1.2-webkit-6.0
```

### Update

```bash
git pull && ./install.sh
gnome-extensions disable devban@pankqx.github.io && gnome-extensions enable devban@pankqx.github.io
```

### Uninstall

```bash
./uninstall.sh          # keeps your settings
./uninstall.sh --purge  # also forgets them
```

## Settings

![Settings](docs/settings.jpg)

| Setting | What it does |
| --- | --- |
| Wallpaper | Animated scene, video or HTML page |
| Scene / frame rate limit | Which built-in scene, and how often it redraws (30 fps by default) |
| Video file / Fit | The video, and whether it fills the screen (crop), shows all of it (letterbox) or stretches |
| HTML file or URL | A local file or a web address |
| Mute / Volume | Audio for videos and pages (muted by default) |
| Pause behind full-size windows | On by default |
| Pause on battery | Off by default |
| Top bar menu | Pause and switch wallpapers from the top bar |

Everything is also available through `gsettings`:

```bash
gsettings --schemadir ~/.local/share/gnome-shell/extensions/devban@pankqx.github.io/schemas \
  set org.gnome.shell.extensions.devban mode video
```

## Make your own HTML wallpaper

Any web page works. To be a good citizen, stop animating while Devban is paused:

```js
addEventListener('devban:pause', () => { running = false; });
addEventListener('devban:play', () => { running = true; requestAnimationFrame(frame); });
// window.devbanPaused is also set
```

Devban pauses `<video>` and `<audio>` elements for you. See [`extension/samples/`](extension/samples) for two complete examples.

## How it works

```
┌──────────────────────── GNOME Shell ─────────────────────────┐
│                                                              │
│  extension.js                                                │
│   ├─ starts renderer.js as a trusted Wayland client          │
│   ├─ turns its windows into hidden desktop windows           │
│   │    (no focus, no clicks, not in dock / Alt+Tab)          │
│   └─ adds a Clutter.Clone of each window to every desktop    │
│      background actor: desktop, overview, workspace switch   │
│                                                              │
│  renderer.js (GTK 4, separate process)                       │
│   └─ one undecorated window per monitor that draws the scene,│
│      the video (GtkMediaFile) or the page (WebKitGTK)        │
└──────────────────────────────────────────────────────────────┘
```

Drawing happens in a separate process, so a misbehaving video or web page can never freeze or crash your desktop. If the renderer does crash, the extension restarts it, and it gives up with a notification if it keeps crashing.

## Troubleshooting

- **See what's happening:** turn on *Debug logging* in settings, then run `journalctl -f -o cat /usr/bin/gnome-shell`.
- **Black or static wallpaper:** check the log for `[devban-renderer]` lines. A missing video backend or WebKit shows up there, and Devban falls back to the animated scene.
- **HTML page won't load:** if WebKit's sandbox can't start on your system (for example, AppArmor blocking bubblewrap), Devban retries without the sandbox, but only for local files. Remote URLs need the sandbox.
- **Wayland or X11?** Run `echo $XDG_SESSION_TYPE`. Both work. On X11 the renderer is one pixel shorter than the screen so GNOME doesn't treat it as a fullscreen app.

## Development

`tools/` has everything needed to test without touching your real session:

```bash
tools/headless-shell.sh            # throwaway headless GNOME Shell (Wayland)
tools/shell-eval.sh 'return global.display.list_all_windows().map(w => w.get_title())'
tools/test-window.js               # a plain window to put on top of the wallpaper
tools/pack.sh                      # build a zip for extensions.gnome.org
```

`tools/devban-test@local` is a development-only helper extension that runs `shell-eval.sh` commands inside the shell and can take screenshots. Never install it on your everyday system.

Tested on GNOME Shell 46 (Ubuntu 24.04) on Wayland and X11, with one or two monitors. The version-specific APIs for GNOME 45 and 47–50 are handled but not yet tested on those versions.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
