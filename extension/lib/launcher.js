// Starts and watches the renderer process.
//
// On Wayland the renderer is spawned through Meta.WaylandClient, which lets
// GNOME Shell recognise its windows for certain and hide them from the
// taskbar, alt-tab and the overview. On X11 a plain subprocess is used and the
// renderer marks its own windows (see renderer.js).

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';

export function isWayland() {
    if (typeof Meta.is_wayland_compositor === 'function')
        return Meta.is_wayland_compositor();
    return global.context?.get_compositor_type?.() === Meta.CompositorType?.WAYLAND;
}

function findGjs() {
    return GLib.find_program_in_path('gjs') ?? GLib.find_program_in_path('gjs-console');
}

export class RendererProcess {
    constructor({extensionDir, monitors, env = {}, log, onExit}) {
        this._extensionDir = extensionDir;
        this._env = env;
        this._monitors = monitors;
        this._log = log;
        this._onExit = onExit;
        this._proc = null;
        this._waylandClient = null;
        this._stdin = null;
        this._stopping = false;
    }

    get pid() {
        const id = this._proc?.get_identifier();
        return id ? Number(id) : 0;
    }

    get running() {
        return this._proc !== null;
    }

    start() {
        const gjs = findGjs();
        if (!gjs)
            throw new Error('gjs was not found. Install it with: sudo apt install gjs');

        const argv = [
            gjs, '-m', GLib.build_filenamev([this._extensionDir, 'renderer', 'renderer.js']),
            '--extension-dir', this._extensionDir,
            '--monitors', this._monitors.map(m => `${m.width}x${m.height}`).join(','),
        ];

        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDIN_PIPE});
        launcher.set_cwd(this._extensionDir);
        // Never let the renderer inherit an X11-only backend choice on Wayland.
        launcher.unsetenv('GDK_BACKEND');
        for (const [key, value] of Object.entries(this._env))
            launcher.setenv(key, value, true);

        this._proc = null;
        if (isWayland()) {
            try {
                this._spawnWayland(launcher, argv);
            } catch (e) {
                this._log(`Meta.WaylandClient failed (${e.message}); using a plain subprocess`);
                this._waylandClient = null;
            }
        }
        if (!this._proc)
            this._proc = launcher.spawnv(argv);

        this._stdin = this._proc.get_stdin_pipe();
        this._stopping = false;
        this.startedAt = Date.now();
        const proc = this._proc;
        proc.wait_async(null, (p, res) => {
            try {
                p.wait_finish(res);
            } catch {}
            const status = p.get_if_exited() ? p.get_exit_status() : -1;
            if (this._proc === proc) {
                this._proc = null;
                this._stdin = null;
                this._waylandClient = null;
            }
            if (!this._stopping)
                this._onExit?.(status);
        });
        this._log(`renderer started (pid ${this.pid}${this._waylandClient ? ', wayland client' : ''})`);
    }

    _spawnWayland(launcher, argv) {
        const WC = Meta.WaylandClient;
        if (WC.new_subprocess) {
            // GNOME 47 and later
            this._waylandClient = WC.new_subprocess(global.context, launcher, argv);
            this._proc = this._waylandClient.get_subprocess();
            return;
        }
        // GNOME 45/46. The constructor gained a context argument along the way.
        try {
            this._waylandClient = WC.new(global.context, launcher);
        } catch {
            this._waylandClient = WC.new(launcher);
        }
        this._proc = this._waylandClient.spawnv(global.display, argv);
    }

    ownsWindow(metaWindow) {
        if (!this._proc)
            return false;
        if (this._waylandClient)
            return this._waylandClient.owns_window(metaWindow);
        return metaWindow.get_pid() === this.pid;
    }

    hideFromWindowList(metaWindow) {
        try {
            this._waylandClient?.hide_from_window_list(metaWindow);
        } catch (e) {
            this._log(`hide_from_window_list failed: ${e.message}`);
        }
    }

    // Turns the window into a desktop window: bottom of the stack, never
    // focused, not in any window list. Returns false where unsupported.
    makeDesktop(metaWindow) {
        if (typeof this._waylandClient?.make_desktop !== 'function')
            return false;
        try {
            this._waylandClient.make_desktop(metaWindow);
            return true;
        } catch (e) {
            this._log(`make_desktop failed: ${e.message}`);
            return false;
        }
    }

    send(command) {
        if (!this._stdin)
            return;
        try {
            this._stdin.write_all(new TextEncoder().encode(`${command}\n`), null);
        } catch (e) {
            this._log(`could not send "${command}": ${e.message}`);
        }
    }

    stop() {
        if (!this._proc)
            return;
        this._stopping = true;
        const proc = this._proc;
        this._proc = null;
        this._waylandClient = null;
        try {
            this._stdin?.close(null);
        } catch {}
        this._stdin = null;
        // The renderer quits when stdin closes; make sure of it.
        proc.send_signal(15);
    }
}
