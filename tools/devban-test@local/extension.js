// Development-only helper. Never ship this: it evaluates arbitrary code.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const CMD = '/tmp/devban-cmd.js';
const OUT = '/tmp/devban-out.txt';

function screenshot(path) {
    return new Promise((resolve, reject) => {
        const file = Gio.File.new_for_path(path);
        const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
        const shooter = new Shell.Screenshot();
        shooter.screenshot(false, stream, (obj, res) => {
            try {
                obj.screenshot_finish(res);
                stream.close(null);
                resolve(path);
            } catch (e) {
                reject(e);
            }
        });
    });
}

export default class TestHarness extends Extension {
    enable() {
        this._id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            const file = Gio.File.new_for_path(CMD);
            if (!file.query_exists(null))
                return GLib.SOURCE_CONTINUE;
            const [, bytes] = file.load_contents(null);
            file.delete(null);
            const code = new TextDecoder().decode(bytes);
            const write = text => GLib.file_set_contents(OUT, String(text));
            try {
                const fn = new Function('GLib', 'Gio', 'Meta', 'Shell', 'Clutter', 'St', 'Main', 'global', 'screenshot',
                    `return (async () => { ${code} })();`);
                fn(GLib, Gio, Meta, Shell, Clutter, St, Main, global, screenshot)
                    .then(r => write(r === undefined ? 'ok' : (typeof r === 'string' ? r : JSON.stringify(r, null, 1))))
                    .catch(e => write(`ERROR: ${e}\n${e.stack}`));
            } catch (e) {
                write(`ERROR: ${e}\n${e.stack}`);
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        GLib.source_remove(this._id);
    }
}
