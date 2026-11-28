// Decides when the wallpaper should be paused, so it costs nothing while you
// can't see it:
//   - paused by hand (top bar menu)
//   - every monitor is covered by a maximized or fullscreen window
//   - running on battery (optional)
// The overview always plays, since the wallpaper is visible there.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

function isMaximized(win) {
    if (typeof win.is_maximized === 'function')
        return win.is_maximized(); // GNOME 49+
    return win.maximized_horizontally && win.maximized_vertically;
}

export class AutoPause {
    constructor({settings, isRendererWindow, onChange}) {
        this._settings = settings;
        this._isRendererWindow = isRendererWindow;
        this._onChange = onChange;
        this._paused = null;
        this._idleId = 0;
        this._onBattery = false;
        this._windowSignals = new Map();
        this._signals = [];
        this._upower = null;
    }

    get paused() {
        return this._paused === true;
    }

    enable() {
        const on = (obj, name, fn) => this._signals.push([obj, obj.connect(name, fn)]);
        const queue = () => this.queue();
        on(global.display, 'window-created', (_d, win) => {
            this._watchWindow(win);
            queue();
        });
        on(global.display, 'restacked', queue);
        on(global.display, 'in-fullscreen-changed', queue);
        on(global.workspace_manager, 'active-workspace-changed', queue);
        on(Main.overview, 'showing', queue);
        on(Main.overview, 'hidden', queue);
        for (const key of ['paused', 'pause-when-covered', 'pause-on-battery'])
            on(this._settings, `changed::${key}`, queue);

        for (const actor of global.get_window_actors())
            this._watchWindow(actor.meta_window);
        this._watchBattery();
        this.queue();
    }

    _watchWindow(win) {
        if (this._windowSignals.has(win))
            return;
        const queue = () => this.queue();
        const ids = [
            win.connect('size-changed', queue),
            win.connect('notify::fullscreen', queue),
            win.connect('notify::minimized', queue),
            win.connect('workspace-changed', queue),
        ];
        ids.push(win.connect('unmanaged', () => {
            this._unwatchWindow(win);
            queue();
        }));
        this._windowSignals.set(win, ids);
    }

    _unwatchWindow(win) {
        for (const id of this._windowSignals.get(win) ?? []) {
            try {
                win.disconnect(id);
            } catch {}
        }
        this._windowSignals.delete(win);
    }

    _watchBattery() {
        Gio.DBusProxy.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusProxyFlags.NONE, null,
            'org.freedesktop.UPower', '/org/freedesktop/UPower', 'org.freedesktop.UPower', null,
            (_src, res) => {
                try {
                    this._upower = Gio.DBusProxy.new_for_bus_finish(res);
                } catch {
                    return; // no UPower: assume mains power
                }
                if (!this._signals)
                    return; // disabled meanwhile
                const read = () => {
                    const v = this._upower.get_cached_property('OnBattery');
                    this._onBattery = v ? v.unpack() : false;
                    this.queue();
                };
                this._upowerId = this._upower.connect('g-properties-changed', read);
                read();
            });
    }

    queue() {
        if (this._idleId)
            return;
        this._idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._idleId = 0;
            this._update();
            return GLib.SOURCE_REMOVE;
        });
    }

    _allMonitorsCovered() {
        const n = global.display.get_n_monitors();
        if (n === 0)
            return false;
        const covered = new Set();
        const workspace = global.workspace_manager.get_active_workspace();
        for (const win of workspace.list_windows()) {
            if (win.minimized || win.window_type !== Meta.WindowType.NORMAL)
                continue;
            if (this._isRendererWindow(win))
                continue;
            if (win.is_fullscreen() || isMaximized(win))
                covered.add(win.get_monitor());
        }
        return covered.size >= n;
    }

    _update() {
        const s = this._settings;
        const overview = Main.overview.visible;
        const paused = s.get_boolean('paused') ||
            (!overview && s.get_boolean('pause-when-covered') && this._allMonitorsCovered()) ||
            (s.get_boolean('pause-on-battery') && this._onBattery);
        if (paused === this._paused)
            return;
        this._paused = paused;
        this._onChange(paused);
    }

    disable() {
        if (this._idleId)
            GLib.source_remove(this._idleId);
        this._idleId = 0;
        for (const [obj, id] of this._signals)
            obj.disconnect(id);
        this._signals = null;
        for (const win of [...this._windowSignals.keys()])
            this._unwatchWindow(win);
        if (this._upower && this._upowerId)
            this._upower.disconnect(this._upowerId);
        this._upower = null;
    }
}
