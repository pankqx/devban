#!/usr/bin/env -S gjs -m
// Devban renderer.
//
// Draws the wallpaper into one undecorated window per monitor. The GNOME Shell
// extension starts this process, hides its windows and clones them into the
// desktop background, so what you see on the desktop is this app.
//
// Arguments:
//   --extension-dir DIR   where the extension lives (for its GSettings schema)
//   --monitors WxH,WxH    logical size of each monitor, in order
//
// Commands arrive on stdin, one per line: play, pause, quit.
// When stdin closes (GNOME Shell went away) the renderer exits.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gdk from 'gi://Gdk?version=4.0';
import Gtk from 'gi://Gtk?version=4.0';
import Cairo from 'cairo';
import System from 'system';

import {Scene} from './scene.js';

const APP_ID = 'io.github.pankqx.Devban.Renderer';
const SCHEMA_ID = 'org.gnome.shell.extensions.devban';
const TITLE_PREFIX = 'devban-renderer-';

let debug = false;
const log = msg => printerr(`[devban-renderer] ${msg}`);
const dlog = msg => debug && log(msg);

function parseArgs(argv) {
    const opts = {extensionDir: null, monitors: []};
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--extension-dir')
            opts.extensionDir = argv[++i];
        else if (argv[i] === '--monitors')
            opts.monitors = argv[++i].split(',').map(s => s.split('x').map(Number));
    }
    if (opts.monitors.length === 0)
        opts.monitors = [[1920, 1080]];
    return opts;
}

function loadSettings(extensionDir) {
    const defaultSource = Gio.SettingsSchemaSource.get_default();
    let source = defaultSource;
    const dir = extensionDir ? GLib.build_filenamev([extensionDir, 'schemas']) : null;
    if (dir && GLib.file_test(GLib.build_filenamev([dir, 'gschemas.compiled']), GLib.FileTest.EXISTS))
        source = Gio.SettingsSchemaSource.new_from_directory(dir, defaultSource, false);
    const schema = source?.lookup(SCHEMA_ID, true);
    if (!schema)
        throw new Error(`GSettings schema ${SCHEMA_ID} not found (looked in ${dir})`);
    return new Gio.Settings({settings_schema: schema});
}

async function optionalModule(uri) {
    try {
        return (await import(uri)).default;
    } catch {
        return null;
    }
}

const GioUnix = await optionalModule('gi://GioUnix?version=2.0');
const GdkX11 = await optionalModule('gi://GdkX11?version=4.0');

const FIT = {
    cover: Gtk.ContentFit.COVER,
    contain: Gtk.ContentFit.CONTAIN,
    fill: Gtk.ContentFit.FILL,
};

function toUri(value) {
    if (!value)
        return null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(value))
        return value;
    const path = value.startsWith('~') ? GLib.get_home_dir() + value.slice(1) : value;
    return GLib.filename_to_uri(path, null);
}

// ---- Content providers. Each one makes a widget per monitor and can play/pause.

class SceneContent {
    constructor(settings) {
        this._style = settings.get_string('scene-style');
        this._fps = settings.get_int('fps');
        this._scenes = [];
    }

    makeWidget() {
        const scene = new Scene(this._style, this._fps);
        this._scenes.push(scene);
        return scene;
    }

    play() {
        this._scenes.forEach(s => s.play());
    }

    pause() {
        this._scenes.forEach(s => s.pause());
    }
}

class VideoContent {
    constructor(settings, path) {
        this._settings = settings;
        const file = Gio.File.new_for_path(path.startsWith('~') ? GLib.get_home_dir() + path.slice(1) : path);
        if (!file.query_exists(null))
            throw new Error(`video not found: ${file.get_path()}`);
        this._media = Gtk.MediaFile.new_for_file(file);
        this._media.loop = true;
        this._applyAudio();
        this._media.connect('notify::error', () => {
            const err = this._media.get_error();
            if (err)
                log(`video error: ${err.message}. Is libgtk-4-media-gstreamer (and gstreamer1.0-libav for H.264) installed?`);
        });
        this._audioIds = ['mute', 'volume'].map(k =>
            settings.connect(`changed::${k}`, () => this._applyAudio()));
        this._media.play();
    }

    _applyAudio() {
        this._media.muted = this._settings.get_boolean('mute');
        this._media.volume = this._settings.get_double('volume');
    }

    makeWidget() {
        return new Gtk.Picture({
            paintable: this._media,
            content_fit: FIT[this._settings.get_string('fit')] ?? Gtk.ContentFit.COVER,
            can_shrink: true,
            hexpand: true,
            vexpand: true,
        });
    }

    play() {
        this._media.play();
    }

    pause() {
        this._media.pause();
    }
}

class WebContent {
    constructor(settings, WebKit, uri) {
        this._settings = settings;
        this._WebKit = WebKit;
        this._uri = uri;
        this._views = [];
        this._muteId = settings.connect('changed::mute', () =>
            this._views.forEach(v => v.set_is_muted(settings.get_boolean('mute'))));
    }

    makeWidget() {
        const view = new this._WebKit.WebView({hexpand: true, vexpand: true});
        const s = view.get_settings();
        s.enable_webgl = true;
        s.allow_file_access_from_file_urls = true;
        s.allow_universal_access_from_file_urls = true;
        s.media_playback_requires_user_gesture = false;
        s.enable_developer_extras = false;
        view.set_background_color(new Gdk.RGBA({red: 0, green: 0, blue: 0, alpha: 1}));
        view.set_is_muted(this._settings.get_boolean('mute'));
        view.connect('context-menu', () => true);
        view.connect('load-failed', (_v, _event, uri, error) => {
            log(`could not load ${uri}: ${error.message}`);
            return false;
        });
        view.load_uri(this._uri);
        this._views.push(view);
        return view;
    }

    _run(script) {
        for (const view of this._views)
            view.evaluate_javascript(script, -1, null, null, null, null);
    }

    // Pages can listen for these events to stop their own animation loops.
    play() {
        this._run("window.devbanPaused=false;document.querySelectorAll('video,audio').forEach(m=>m.play().catch(()=>{}));window.dispatchEvent(new Event('devban:play'));");
    }

    pause() {
        this._run("window.devbanPaused=true;document.querySelectorAll('video,audio').forEach(m=>m.pause());window.dispatchEvent(new Event('devban:pause'));");
    }
}

async function makeContent(settings) {
    const mode = settings.get_string('mode');
    try {
        if (mode === 'video') {
            const path = settings.get_string('video-path');
            if (!path)
                throw new Error('no video chosen yet');
            return new VideoContent(settings, path);
        }
        if (mode === 'web') {
            const uri = toUri(settings.get_string('web-uri'));
            if (!uri)
                throw new Error('no HTML file or URL chosen yet');
            if (GLib.getenv('DEVBAN_WEB_NO_SANDBOX') === '1') {
                // WebKit's sandbox couldn't start on this system. Only run
                // pages from your own disk without it, never remote ones.
                if (!uri.startsWith('file://'))
                    throw new Error("WebKit's sandbox doesn't work on this system, so only local HTML files can be used");
                log("WebKit's sandbox failed to start; running this local page without it");
                GLib.setenv('WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS', '1', true);
            }
            const WebKit = await optionalModule('gi://WebKit?version=6.0');
            if (!WebKit)
                throw new Error('WebKitGTK 6.0 is missing. Install it with: sudo apt install gir1.2-webkit-6.0');
            return new WebContent(settings, WebKit, uri);
        }
    } catch (e) {
        log(`${e.message}; showing the built-in scene instead`);
    }
    return new SceneContent(settings);
}

// ---- The app

const opts = parseArgs(System.programArgs);
let settings;
try {
    settings = loadSettings(opts.extensionDir);
} catch (e) {
    log(e.message);
    System.exit(2);
}
debug = settings.get_boolean('debug');

GLib.set_prgname('devban-renderer');
GLib.set_application_name('Devban');

const app = new Gtk.Application({
    application_id: APP_ID,
    flags: Gio.ApplicationFlags.NON_UNIQUE,
});

let content = null;
const windows = [];

function addCss() {
    const provider = new Gtk.CssProvider();
    const css = 'window.devban, window.devban > * { background: #000; }';
    if (provider.load_from_string)
        provider.load_from_string(css);
    else
        provider.load_from_data(css, -1);
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), provider,
        Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
}

const isX11 = () => GdkX11 && Gdk.Display.get_default() instanceof GdkX11.X11Display;

// An empty input region makes every click pass straight through the window,
// to the desktop icons and background underneath.
function passThroughInput(surface) {
    surface.set_input_region(new Cairo.Region());
}

function makeWindow(index, [width, height]) {
    // On X11, mutter treats an undecorated window that exactly fills a monitor
    // as fullscreen (which hides the top bar). One pixel short avoids that;
    // GNOME Shell stretches the picture to the full monitor anyway.
    if (isX11())
        height -= 1;
    const win = new Gtk.ApplicationWindow({
        application: app,
        title: `${TITLE_PREFIX}${index}`,
        decorated: false,
        // Resizable so GNOME Shell can size it to exactly match the monitor.
        resizable: true,
        default_width: width,
        default_height: height,
    });
    win.add_css_class('devban');
    const child = content.makeWidget();
    // GTK keeps new windows inside the work area (the screen minus the top
    // bar) unless the content itself needs more room. A wallpaper needs the
    // whole monitor, so ask for exactly that as a minimum.
    child.set_size_request(width, height);
    win.set_child(child);
    // On X11 GTK 4 can still mark the window as not belonging in taskbars,
    // alt-tab or the overview. On Wayland the shell does this for us.
    win.connect('realize', () => {
        const surface = win.get_surface();
        passThroughInput(surface);
        surface.connect('layout', () => passThroughInput(surface));
        if (GdkX11 && surface instanceof GdkX11.X11Surface) {
            surface.set_skip_taskbar_hint(true);
            surface.set_skip_pager_hint(true);
        }
    });
    if (debug) {
        // Should never fire: clicks are meant to fall through to the desktop.
        const click = new Gtk.GestureClick();
        click.connect('pressed', () => log(`window ${index} received a click`));
        win.add_controller(click);
    }
    win.present();
    dlog(`window ${index} ${width}x${height}`);
    return win;
}

function handleCommand(line) {
    dlog(`command: ${line}`);
    switch (line) {
    case 'play':
        content?.play();
        break;
    case 'pause':
        content?.pause();
        break;
    case 'quit':
        app.quit();
        break;
    default:
        if (line)
            log(`unknown command: ${line}`);
    }
}

function listenOnStdin() {
    const InputStream = GioUnix?.InputStream ?? Gio.UnixInputStream;
    const stream = new Gio.DataInputStream({
        base_stream: new InputStream({fd: 0, close_fd: false}),
    });
    const next = () => {
        stream.read_line_async(GLib.PRIORITY_DEFAULT, null, (s, res) => {
            let line = null;
            try {
                [line] = s.read_line_finish_utf8(res);
            } catch (e) {
                log(`stdin: ${e.message}`);
            }
            if (line === null) {
                dlog('stdin closed, exiting');
                app.quit();
                return;
            }
            handleCommand(line.trim());
            next();
        });
    };
    next();
}

app.connect('activate', async () => {
    if (windows.length)
        return;
    app.hold();
    addCss();
    content = await makeContent(settings);
    opts.monitors.forEach((size, i) => windows.push(makeWindow(i, size)));
    if (settings.get_boolean('paused'))
        content.pause();
    listenOnStdin();
    app.release();
});

const status = await app.runAsync([System.programInvocationName]);
System.exit(status);
