// Devban: live wallpapers for GNOME Shell.
//
// How it works:
//   1. A separate GTK 4 app (renderer/renderer.js) draws the wallpaper into one
//      undecorated window per monitor.
//   2. This extension recognises those windows, hides them from the taskbar,
//      alt-tab and overview, and tucks them invisibly under everything so
//      they never cover anything, take focus or take clicks.
//   3. Each desktop background actor gets a Clutter.Clone of the matching
//      window, so the live picture is painted exactly where the wallpaper is.

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as WorkspaceAnimation from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {RendererProcess, isWayland} from './lib/launcher.js';
import {BackgroundHook, LiveLayer} from './lib/wallpaper.js';
import {AutoPause} from './lib/autopause.js';
import {Indicator} from './lib/indicator.js';

const TITLE_RE = /^devban-renderer-(\d+)$/;
const RESTART_KEYS = new Set(['mode', 'video-path', 'web-uri', 'fit', 'scene-style', 'fps']);
const MAX_CRASHES = 4;
// A renderer that dies this soon after starting in web mode most likely hit
// WebKit's sandbox failing to start (e.g. AppArmor blocking bubblewrap).
const EARLY_EXIT_MS = 15 * 1000;
const CRASH_WINDOW_MS = 60 * 1000;

export default class DevbanExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._debug = this._settings.get_boolean('debug');
        this._layers = new Set();
        this._windows = new Map(); // monitor index -> {win, ids}
        this._pending = new Map(); // window -> notify::title handler
        this._signals = [];
        this._crashes = [];
        this._restartId = 0;
        this._renderer = null;
        this._webNoSandbox = false;

        this._hook = new BackgroundHook(actor => this._attachLayer(actor));
        this._hook.enable();
        this._patchWorkspaceAnimation();

        const on = (obj, name, fn) => this._signals.push([obj, obj.connect(name, fn)]);
        on(global.display, 'window-created', (_d, win) => this._onWindowCreated(win));
        on(Main.layoutManager, 'monitors-changed', () => this._scheduleRestart(500));
        on(Main.overview, 'showing', () => this._hook.scan());
        on(this._settings, 'changed', (_s, key) => this._onSettingChanged(key));

        this._autoPause = new AutoPause({
            settings: this._settings,
            isRendererWindow: win => this._isRendererWindow(win),
            onChange: paused => {
                this._log(paused ? 'pausing' : 'playing');
                this._renderer?.send(paused ? 'pause' : 'play');
            },
        });
        this._autoPause.enable();

        this._indicator = null;
        this._syncIndicator();
        this._startRenderer();
    }

    disable() {
        if (this._restartId)
            GLib.source_remove(this._restartId);
        this._restartId = 0;

        for (const [obj, id] of this._signals)
            obj.disconnect(id);
        this._signals = [];

        this._autoPause.disable();
        this._autoPause = null;
        this._indicator?.destroy();
        this._indicator = null;

        this._stopRenderer();
        this._hook.disable();
        this._hook = null;
        this._unpatchWorkspaceAnimation();
        for (const layer of [...this._layers])
            layer.destroy();
        this._layers.clear();
        this._settings = null;
    }

    // While switching workspaces GNOME Shell draws clones of every window. It
    // already puts desktop windows into the background; make sure ours are
    // treated that way too (on X11 they can't be real desktop windows).
    _patchWorkspaceAnimation() {
        const proto = WorkspaceAnimation.WorkspaceGroup?.prototype;
        if (typeof proto?._isDesktopWindow !== 'function')
            return;
        const original = proto._isDesktopWindow;
        const isRenderer = win => this._isRendererWindow(win);
        this._origIsDesktopWindow = original;
        proto._isDesktopWindow = function (metaWindow) {
            return original.call(this, metaWindow) || isRenderer(metaWindow);
        };
    }

    _unpatchWorkspaceAnimation() {
        if (this._origIsDesktopWindow)
            WorkspaceAnimation.WorkspaceGroup.prototype._isDesktopWindow = this._origIsDesktopWindow;
        this._origIsDesktopWindow = null;
    }

    _log(msg) {
        if (this._debug)
            console.log(`[devban] ${msg}`);
    }

    // ---- Renderer process

    _startRenderer() {
        const monitors = Main.layoutManager.monitors.map(m => ({width: m.width, height: m.height}));
        const env = {};
        if (this._webNoSandbox)
            env.DEVBAN_WEB_NO_SANDBOX = '1';
        this._renderer = new RendererProcess({
            extensionDir: this.path,
            monitors,
            env,
            log: msg => this._log(msg),
            onExit: status => this._onRendererExit(status),
        });
        try {
            this._renderer.start();
        } catch (e) {
            this._renderer = null;
            console.warn(`[devban] ${e.message}`);
            Main.notifyError('Devban could not start', e.message);
        }
    }

    _stopRenderer() {
        for (const [win, id] of this._pending) {
            try {
                win.disconnect(id);
            } catch {}
        }
        this._pending.clear();
        for (const index of [...this._windows.keys()])
            this._forgetWindow(index);
        this._renderer?.stop();
        this._renderer = null;
    }

    _scheduleRestart(delay) {
        if (this._restartId)
            GLib.source_remove(this._restartId);
        this._restartId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._restartId = 0;
            this._stopRenderer();
            this._startRenderer();
            return GLib.SOURCE_REMOVE;
        });
    }

    _onRendererExit(status) {
        console.warn(`[devban] renderer exited with status ${status}`);
        const early = Date.now() - (this._renderer?.startedAt ?? 0) < EARLY_EXIT_MS;
        if (early && !this._webNoSandbox && this._settings.get_string('mode') === 'web') {
            console.warn('[devban] web renderer crashed on start; retrying without the WebKit sandbox (local files only)');
            this._webNoSandbox = true;
            this._renderer = null;
            this._scheduleRestart(200);
            return;
        }
        const now = Date.now();
        this._crashes = this._crashes.filter(t => now - t < CRASH_WINDOW_MS);
        this._crashes.push(now);
        for (const index of [...this._windows.keys()])
            this._forgetWindow(index);
        this._renderer = null;
        if (this._crashes.length > MAX_CRASHES) {
            Main.notifyError('Devban stopped',
                'The wallpaper renderer keeps crashing. Run "journalctl -f -o cat /usr/bin/gnome-shell" to see why, then toggle the extension off and on.');
            return;
        }
        this._scheduleRestart(1000 * this._crashes.length);
    }

    _onSettingChanged(key) {
        if (key === 'debug')
            this._debug = this._settings.get_boolean('debug');
        else if (key === 'show-indicator')
            this._syncIndicator();
        if (key === 'mode' || key === 'web-uri')
            this._webNoSandbox = false;
        if (RESTART_KEYS.has(key))
            this._scheduleRestart(400);
    }

    // ---- Renderer windows

    _isRendererWindow(win) {
        if (this._renderer?.ownsWindow(win))
            return true;
        for (const {win: w} of this._windows.values()) {
            if (w === win)
                return true;
        }
        return false;
    }

    _onWindowCreated(win) {
        if (!this._renderer?.ownsWindow(win))
            return;
        // Hide it from the dock and alt-tab straight away.
        this._renderer.hideFromWindowList(win);
        this._hideActor(win);

        if (this._tryAdopt(win))
            return;
        // The title can arrive a moment after the window itself.
        const id = win.connect('notify::title', () => {
            if (this._tryAdopt(win)) {
                win.disconnect(id);
                this._pending.delete(win);
            }
        });
        this._pending.set(win, id);
        win.connect('unmanaged', () => this._pending.delete(win));
    }

    _tryAdopt(win) {
        const match = TITLE_RE.exec(win.get_title() ?? '');
        if (!match)
            return false;
        this._adoptWindow(win, Number(match[1]));
        return true;
    }

    // The real window stays invisible: its actor is hidden (the clones paint
    // it anyway) and fully transparent as a fallback. A hidden actor is also
    // left out of mutter's occlusion culling, which would otherwise clip the
    // clones wherever another window's opaque region overlaps.
    _hideActor(win) {
        const actor = win.get_compositor_private();
        if (!actor)
            return null;
        actor.opacity = 0;
        if (actor.visible)
            actor.hide();
        return actor;
    }

    // Keep the real window out of the way: hidden, at the very bottom of the
    // stack, on every workspace, on its own monitor and without keyboard
    // focus. The renderer also gives it an empty input region, so clicks fall
    // through to the desktop (icons included) underneath.
    _tuck(win, index) {
        this._hideActor(win);
        // Size it to the whole monitor first: desktop windows can't be
        // resized afterwards. (Only on Wayland: on X11 a window exactly the
        // size of the monitor counts as fullscreen, so the renderer stays a
        // pixel short there.)
        if (isWayland() && index < global.display.get_n_monitors()) {
            const g = global.display.get_monitor_geometry(index);
            const f = win.get_frame_rect();
            if (f.x !== g.x || f.y !== g.y || f.width !== g.width || f.height !== g.height)
                win.move_resize_frame(false, g.x, g.y, g.width, g.height);
        }
        if (win.window_type !== Meta.WindowType.DESKTOP &&
            !this._renderer?.makeDesktop(win))
            win.lower(); // X11: bottom of the normal windows, input passes through
        if (!win.is_on_all_workspaces())
            win.stick();
        if (global.display.focus_window === win)
            this._restoreFocus(win);
    }

    _restoreFocus(win) {
        const time = global.get_current_time();
        const workspace = global.workspace_manager.get_active_workspace();
        const next = global.display.get_tab_list(0, workspace).find(w => w !== win);
        if (next)
            next.activate(time);
    }

    _adoptWindow(win, index) {
        this._forgetWindow(index);
        this._log(`adopting renderer window ${index}`);
        const actor = this._hideActor(win);
        if (actor)
            Main.wm.skipNextEffect(actor); // no map animation

        const entry = {win, ids: [], actor: null, actorIds: []};
        this._windows.set(index, entry);
        entry.ids = [
            win.connect('shown', () => this._tuck(win, index)),
            win.connect('focus', () => this._restoreFocus(win)),
            win.connect('unmanaged', () => this._forgetWindow(index)),
        ];
        this._watchActor(entry);
        this._tuck(win, index);

        for (const layer of this._layers) {
            if (layer.monitor === index)
                layer.setSource(win.get_compositor_private(), win);
        }
        this._renderer?.send(this._autoPause.paused ? 'pause' : 'play');
    }

    // Mutter re-shows window actors when it re-syncs the stack. Hide ours
    // again straight away, in the same frame.
    _watchActor(entry) {
        const actor = entry.win.get_compositor_private();
        if (!actor || actor === entry.actor)
            return;
        entry.actor = actor;
        entry.actorIds = [
            actor.connect('notify::visible', () => {
                if (actor.visible)
                    actor.hide();
            }),
            actor.connect('notify::opacity', () => {
                if (actor.opacity !== 0)
                    actor.opacity = 0;
            }),
        ];
    }

    _forgetWindow(index) {
        const entry = this._windows.get(index);
        if (!entry)
            return;
        this._windows.delete(index);
        for (const id of entry.ids) {
            try {
                entry.win.disconnect(id);
            } catch {}
        }
        for (const id of entry.actorIds) {
            try {
                entry.actor.disconnect(id);
            } catch {}
        }
        for (const layer of this._layers) {
            if (layer.monitor === index)
                layer.setSource(null, null);
        }
    }

    // ---- Background layers

    _attachLayer(backgroundActor) {
        if (backgroundActor._devbanLayer)
            return;
        const layer = new LiveLayer(backgroundActor);
        backgroundActor._devbanLayer = layer;
        backgroundActor.add_child(layer);
        this._layers.add(layer);
        layer.connect('destroy', () => {
            this._layers.delete(layer);
            if (backgroundActor._devbanLayer === layer)
                delete backgroundActor._devbanLayer;
        });
        const entry = this._windows.get(layer.monitor);
        if (entry)
            layer.setSource(entry.win.get_compositor_private(), entry.win);
    }

    // ---- Top bar menu

    _syncIndicator() {
        const want = this._settings.get_boolean('show-indicator');
        if (want && !this._indicator) {
            this._indicator = new Indicator(this);
            Main.panel.addToStatusArea(this.uuid, this._indicator);
        } else if (!want && this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }
}
