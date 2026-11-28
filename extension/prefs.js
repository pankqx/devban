// Devban settings window.

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const MODES = [
    ['scene', 'Animated scene'],
    ['video', 'Video'],
    ['web', 'HTML page'],
];
const STYLES = [
    ['aurora', 'Aurora'],
    ['ember', 'Ember'],
    ['tide', 'Tide'],
];
const FITS = [
    ['cover', 'Fill the screen (crop)'],
    ['contain', 'Show all (letterbox)'],
    ['fill', 'Stretch'],
];

// An Adw.ComboRow backed by a string-valued setting.
function comboRow(settings, key, title, options, subtitle = '') {
    const row = new Adw.ComboRow({
        title,
        subtitle,
        model: Gtk.StringList.new(options.map(([, label]) => label)),
    });
    const sync = () => {
        const i = options.findIndex(([value]) => value === settings.get_string(key));
        row.selected = Math.max(0, i);
    };
    sync();
    row.connect('notify::selected', () => {
        const value = options[row.selected]?.[0];
        if (value && value !== settings.get_string(key))
            settings.set_string(key, value);
    });
    const id = settings.connect(`changed::${key}`, sync);
    row.connect('destroy', () => settings.disconnect(id));
    return row;
}

function switchRow(settings, key, title, subtitle = '') {
    const row = new Adw.SwitchRow({title, subtitle});
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

function displayPath(path) {
    const home = GLib.get_home_dir();
    return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

export default class DevbanPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings; // keep alive with the window
        window.set_default_size(640, 760);

        const page = new Adw.PreferencesPage({
            title: 'Wallpaper',
            icon_name: 'preferences-desktop-wallpaper-symbolic',
        });
        window.add(page);

        // ---- What to show
        const show = new Adw.PreferencesGroup({
            title: 'What to show',
            description: 'Changes apply right away.',
        });
        page.add(show);
        show.add(comboRow(settings, 'mode', 'Wallpaper', MODES));

        const style = comboRow(settings, 'scene-style', 'Scene', STYLES,
            'Drawn on the GPU. No files needed.');
        show.add(style);

        // Video
        const videoRow = new Adw.ActionRow({title: 'Video file'});
        const syncVideo = () => {
            const path = settings.get_string('video-path');
            videoRow.subtitle = path ? displayPath(path) : 'None chosen yet';
        };
        syncVideo();
        settings.connect('changed::video-path', syncVideo);
        const chooseVideo = new Gtk.Button({label: 'Choose…', valign: Gtk.Align.CENTER});
        chooseVideo.connect('clicked', () => this._pickFile(window, 'Choose a video',
            [['Videos', ['video/*']]], file => settings.set_string('video-path', file.get_path())));
        videoRow.add_suffix(chooseVideo);
        videoRow.activatable_widget = chooseVideo;
        show.add(videoRow);
        const fit = comboRow(settings, 'fit', 'Fit', FITS);
        show.add(fit);

        // Web
        const webRow = new Adw.EntryRow({
            title: 'HTML file or URL',
            show_apply_button: true,
            text: settings.get_string('web-uri'),
        });
        webRow.connect('apply', () => settings.set_string('web-uri', webRow.text.trim()));
        settings.connect('changed::web-uri', () => {
            if (webRow.text !== settings.get_string('web-uri'))
                webRow.text = settings.get_string('web-uri');
        });
        const chooseHtml = new Gtk.Button({
            icon_name: 'document-open-symbolic',
            tooltip_text: 'Choose an HTML file',
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        chooseHtml.connect('clicked', () => this._pickFile(window, 'Choose an HTML file',
            [['Web pages', ['text/html']]], file => settings.set_string('web-uri', file.get_path())));
        webRow.add_suffix(chooseHtml);
        show.add(webRow);

        const samples = new Adw.ActionRow({
            title: 'Samples',
            subtitle: 'Needs WebKitGTK 6.0: sudo apt install gir1.2-webkit-6.0',
        });
        for (const [label, file] of [['Ink flow', 'flow.html'], ['Clock', 'clock.html']]) {
            const button = new Gtk.Button({label, valign: Gtk.Align.CENTER});
            button.connect('clicked', () =>
                settings.set_string('web-uri', GLib.build_filenamev([this.path, 'samples', file])));
            samples.add_suffix(button);
        }
        show.add(samples);

        // ---- Sound
        const sound = new Adw.PreferencesGroup({title: 'Sound'});
        page.add(sound);
        sound.add(switchRow(settings, 'mute', 'Mute'));
        const volumeRow = new Adw.ActionRow({title: 'Volume'});
        const volume = new Gtk.Scale({
            adjustment: new Gtk.Adjustment({lower: 0, upper: 1, step_increment: 0.05}),
            draw_value: false,
            hexpand: true,
            valign: Gtk.Align.CENTER,
            width_request: 220,
        });
        settings.bind('volume', volume.adjustment, 'value', Gio.SettingsBindFlags.DEFAULT);
        settings.bind('mute', volumeRow, 'sensitive', Gio.SettingsBindFlags.INVERT_BOOLEAN);
        volumeRow.add_suffix(volume);
        sound.add(volumeRow);

        // ---- Battery & performance
        const perf = new Adw.PreferencesGroup({
            title: 'Battery &amp; performance',
            description: 'Devban pauses whenever you can\'t see it.',
        });
        page.add(perf);
        perf.add(switchRow(settings, 'pause-when-covered', 'Pause behind full-size windows',
            'When a maximized or fullscreen window covers every screen'));
        perf.add(switchRow(settings, 'pause-on-battery', 'Pause on battery'));
        const fps = new Adw.SpinRow({
            title: 'Frame rate limit',
            subtitle: 'For animated scenes. Lower saves power.',
            adjustment: new Gtk.Adjustment({lower: 5, upper: 60, step_increment: 5}),
        });
        settings.bind('fps', fps, 'value', Gio.SettingsBindFlags.DEFAULT);
        perf.add(fps);

        // ---- Extras
        const extras = new Adw.PreferencesGroup({title: 'Extras'});
        page.add(extras);
        extras.add(switchRow(settings, 'show-indicator', 'Top bar menu',
            'Pause, play and switch wallpapers from the top bar'));
        extras.add(switchRow(settings, 'debug', 'Debug logging',
            'See it with: journalctl -f -o cat /usr/bin/gnome-shell'));

        // Only show the rows that matter for the current mode.
        const syncMode = () => {
            const mode = settings.get_string('mode');
            style.visible = mode === 'scene';
            fps.visible = mode === 'scene';
            videoRow.visible = mode === 'video';
            fit.visible = mode === 'video';
            webRow.visible = mode === 'web';
            samples.visible = mode === 'web';
            sound.visible = mode !== 'scene';
        };
        syncMode();
        settings.connect('changed::mode', syncMode);
    }

    _pickFile(window, title, filters, onPicked) {
        const store = new Gio.ListStore({item_type: Gtk.FileFilter});
        for (const [name, mimeTypes] of filters) {
            const filter = new Gtk.FileFilter({name});
            mimeTypes.forEach(m => filter.add_mime_type(m));
            store.append(filter);
        }
        const dialog = new Gtk.FileDialog({title, filters: store, modal: true});
        dialog.open(window, null, (d, res) => {
            try {
                const file = d.open_finish(res);
                if (file)
                    onPicked(file);
            } catch {
                // cancelled
            }
        });
    }
}
