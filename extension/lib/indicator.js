// Top bar menu: pause/play, switch mode, open settings.

import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const MODES = [
    ['scene', 'Animated scene'],
    ['video', 'Video'],
    ['web', 'HTML page'],
];

export const Indicator = GObject.registerClass(
class DevbanIndicator extends PanelMenu.Button {
    constructor(extension) {
        super(0.5, 'Devban');
        this._settings = extension.getSettings();
        const iconPath = `${extension.path}/icons/devban-symbolic.svg`;
        this.add_child(new St.Icon({
            gicon: Gio.FileIcon.new(Gio.File.new_for_path(iconPath)),
            style_class: 'system-status-icon',
        }));

        this._pauseItem = new PopupMenu.PopupSwitchMenuItem('Pause wallpaper',
            this._settings.get_boolean('paused'));
        this._pauseItem.connect('toggled', (_item, state) =>
            this._settings.set_boolean('paused', state));
        this.menu.addMenuItem(this._pauseItem);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._modeItems = new Map();
        for (const [mode, label] of MODES) {
            const item = new PopupMenu.PopupMenuItem(label);
            item.connect('activate', () => this._settings.set_string('mode', mode));
            this.menu.addMenuItem(item);
            this._modeItems.set(mode, item);
        }
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction('Settings…', () => extension.openPreferences());

        this._settingsIds = [
            this._settings.connect('changed::paused', () =>
                this._pauseItem.setToggleState(this._settings.get_boolean('paused'))),
            this._settings.connect('changed::mode', () => this._syncMode()),
        ];
        this._syncMode();
        this.connect('destroy', () => {
            for (const id of this._settingsIds)
                this._settings.disconnect(id);
            this._settingsIds = [];
        });
    }

    _syncMode() {
        const current = this._settings.get_string('mode');
        for (const [mode, item] of this._modeItems) {
            item.setOrnament(mode === current
                ? PopupMenu.Ornament.DOT
                : PopupMenu.Ornament.NONE);
        }
    }
});
