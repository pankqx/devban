// Puts the renderer's windows into the desktop background.
//
// Every Meta.BackgroundActor (the desktop, and each workspace in the overview)
// gets a LiveLayer child. The layer holds a Clutter.Clone of the renderer
// window for that monitor, so the live picture sits exactly where the static
// wallpaper is: under every window and desktop icon.

import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';

export const LiveLayer = GObject.registerClass(
class DevbanLiveLayer extends Clutter.Actor {
    constructor(backgroundActor) {
        super({reactive: false, clip_to_allocation: true});
        this._background = backgroundActor;
        this.monitor = backgroundActor.monitor;
        this._clone = null;
        this._metaWindow = null;
        this._sizeId = 0;
        this.add_constraint(new Clutter.BindConstraint({
            source: backgroundActor,
            coordinate: Clutter.BindCoordinate.SIZE,
        }));
        // Runs however we get destroyed, including with our background.
        this.connect('destroy', () => this._dropSource());
    }

    setSource(windowActor, metaWindow) {
        if (this._clone?.source === windowActor && windowActor)
            return;
        this._dropSource();
        if (!windowActor)
            return;
        this._metaWindow = metaWindow;
        this._clone = new Clutter.Clone({source: windowActor, opacity: 0});
        this.add_child(this._clone);
        this._sizeId = metaWindow.connect('size-changed', () => this.queue_relayout());
        this._clone.ease({
            opacity: 255,
            duration: 500,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    _dropSource() {
        if (this._sizeId && this._metaWindow) {
            try {
                this._metaWindow.disconnect(this._sizeId);
            } catch {}
        }
        this._sizeId = 0;
        this._metaWindow = null;
        const clone = this._clone;
        this._clone = null;
        clone?.destroy();
    }

    vfunc_allocate(box) {
        this.set_allocation(box);
        if (!this._clone)
            return;
        const width = box.get_width();
        const height = box.get_height();
        // Scale the window's visible frame to cover the layer without
        // distorting it (crop rather than stretch if the aspect ratio is off),
        // and push any client-side shadow outside the visible area.
        let x1 = 0, y1 = 0, x2 = width, y2 = height;
        const win = this._metaWindow;
        if (win) {
            const frame = win.get_frame_rect();
            const buffer = win.get_buffer_rect();
            if (frame.width > 0 && frame.height > 0) {
                const scale = Math.max(width / frame.width, height / frame.height);
                const offsetX = (width - frame.width * scale) / 2;
                const offsetY = (height - frame.height * scale) / 2;
                x1 = offsetX + (buffer.x - frame.x) * scale;
                y1 = offsetY + (buffer.y - frame.y) * scale;
                x2 = x1 + buffer.width * scale;
                y2 = y1 + buffer.height * scale;
            }
        }
        const childBox = new Clutter.ActorBox();
        childBox.set_origin(x1, y1);
        childBox.set_size(x2 - x1, y2 - y1);
        this._clone.allocate(childBox);
    }

});

// Finds every background actor, now and later, and hands it to `onActor`.
export class BackgroundHook {
    constructor(onActor) {
        this._onActor = onActor;
        this._original = null;
    }

    enable() {
        const proto = Background.BackgroundManager.prototype;
        if (typeof proto._createBackgroundActor === 'function') {
            const original = proto._createBackgroundActor;
            const onActor = this._onActor;
            this._original = original;
            proto._createBackgroundActor = function (...args) {
                const actor = original.apply(this, args);
                try {
                    onActor(actor);
                } catch (e) {
                    console.error(`[devban] ${e}`);
                }
                return actor;
            };
        }
        this.scan();
    }

    // Also catches backgrounds created before we were enabled, or by code
    // paths that skip the patched method.
    scan() {
        const walk = actor => {
            if (actor instanceof Meta.BackgroundActor)
                this._onActor(actor);
            for (const child of actor.get_children())
                walk(child);
        };
        walk(global.stage);
    }

    disable() {
        if (this._original) {
            Background.BackgroundManager.prototype._createBackgroundActor = this._original;
            this._original = null;
        }
    }
}
