// Built-in animated scenes. Everything is drawn with GtkSnapshot so GTK's GPU
// renderer does the work: a few soft "light" textures are generated once at
// startup and then moved, scaled and faded every frame.

import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gdk from 'gi://Gdk?version=4.0';
import Gtk from 'gi://Gtk?version=4.0';
import Graphene from 'gi://Graphene';

const hex = (h, a = 1) => {
    const n = parseInt(h.slice(1), 16);
    return {r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, a};
};

// Each light: colour, resting position (fraction of width/height), radius
// (fraction of the longer side), drift distance, speed and phase.
export const STYLES = {
    aurora: {
        base: hex('#04060d'),
        lights: [
            {c: '#12c8a6', x: 0.22, y: 0.30, r: 0.55, dx: 0.10, dy: 0.06, s: 0.050, p: 0.0, o: 0.55},
            {c: '#5b3cff', x: 0.78, y: 0.25, r: 0.60, dx: 0.08, dy: 0.10, s: 0.037, p: 1.7, o: 0.55},
            {c: '#1f7bff', x: 0.55, y: 0.80, r: 0.65, dx: 0.12, dy: 0.05, s: 0.031, p: 3.1, o: 0.45},
            {c: '#b23cff', x: 0.10, y: 0.85, r: 0.40, dx: 0.06, dy: 0.08, s: 0.061, p: 4.4, o: 0.35},
            {c: '#3dffb0', x: 0.92, y: 0.70, r: 0.35, dx: 0.07, dy: 0.09, s: 0.072, p: 5.2, o: 0.30},
            {c: '#ff4fa3', x: 0.48, y: 0.12, r: 0.30, dx: 0.15, dy: 0.04, s: 0.044, p: 2.6, o: 0.22},
        ],
    },
    ember: {
        base: hex('#080304'),
        lights: [
            {c: '#ff3b2f', x: 0.25, y: 0.75, r: 0.55, dx: 0.08, dy: 0.06, s: 0.045, p: 0.4, o: 0.50},
            {c: '#ff9f1c', x: 0.70, y: 0.85, r: 0.45, dx: 0.10, dy: 0.05, s: 0.058, p: 2.0, o: 0.40},
            {c: '#c2185b', x: 0.80, y: 0.30, r: 0.60, dx: 0.07, dy: 0.10, s: 0.033, p: 3.5, o: 0.45},
            {c: '#6a1b9a', x: 0.15, y: 0.20, r: 0.50, dx: 0.09, dy: 0.07, s: 0.040, p: 5.0, o: 0.40},
            {c: '#ffd166', x: 0.50, y: 0.55, r: 0.25, dx: 0.18, dy: 0.12, s: 0.080, p: 1.1, o: 0.18},
        ],
    },
    tide: {
        base: hex('#020812'),
        lights: [
            {c: '#00b4d8', x: 0.20, y: 0.40, r: 0.60, dx: 0.10, dy: 0.08, s: 0.035, p: 0.0, o: 0.50},
            {c: '#0353a4', x: 0.75, y: 0.20, r: 0.65, dx: 0.07, dy: 0.07, s: 0.027, p: 2.2, o: 0.60},
            {c: '#48cae4', x: 0.65, y: 0.80, r: 0.45, dx: 0.12, dy: 0.06, s: 0.049, p: 4.0, o: 0.40},
            {c: '#7b2cbf', x: 0.05, y: 0.90, r: 0.40, dx: 0.06, dy: 0.05, s: 0.058, p: 1.3, o: 0.30},
            {c: '#caf0f8', x: 0.45, y: 0.45, r: 0.22, dx: 0.20, dy: 0.15, s: 0.067, p: 3.3, o: 0.12},
        ],
    },
};

function memoryTexture(size, pixel) {
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const [r, g, b, a] = pixel(x, y);
            const i = (y * size + x) * 4;
            // Premultiplied alpha.
            data[i] = Math.round(r * a * 255);
            data[i + 1] = Math.round(g * a * 255);
            data[i + 2] = Math.round(b * a * 255);
            data[i + 3] = Math.round(a * 255);
        }
    }
    return Gdk.MemoryTexture.new(size, size, Gdk.MemoryFormat.R8G8B8A8_PREMULTIPLIED,
        new GLib.Bytes(data), size * 4);
}

// A soft round light: bright centre fading smoothly to nothing at the edge.
function lightTexture(color) {
    const size = 128;
    const half = size / 2;
    return memoryTexture(size, (x, y) => {
        const d = Math.min(1, Math.hypot(x + 0.5 - half, y + 0.5 - half) / half);
        const t = 1 - d;
        const a = t * t * (3 - 2 * t); // smoothstep
        return [color.r, color.g, color.b, a * a];
    });
}

// Darkens the corners so the lights feel deep rather than flat.
function vignetteTexture() {
    const size = 128;
    const half = size / 2;
    return memoryTexture(size, (x, y) => {
        const d = Math.hypot(x + 0.5 - half, y + 0.5 - half) / (half * Math.SQRT2);
        const a = Math.max(0, Math.min(1, (d - 0.45) / 0.55));
        return [0, 0, 0, a * a * 0.85];
    });
}

// Fine grain, tiled over the screen, so gradients never band.
function grainTexture() {
    let seed = 1337;
    const rand = () => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed / 0x7fffffff;
    };
    return memoryTexture(128, () => {
        const v = rand();
        return [v, v, v, 0.035];
    });
}

const rect = (x, y, w, h) => new Graphene.Rect().init(x, y, w, h);

export const Scene = GObject.registerClass(
class DevbanScene extends Gtk.Widget {
    constructor(style = 'aurora', fps = 30) {
        super({hexpand: true, vexpand: true});
        this._style = STYLES[style] ?? STYLES.aurora;
        this._interval = 1e6 / Math.max(1, fps);
        this._lights = this._style.lights.map(l => ({...l, tex: lightTexture(hex(l.c))}));
        this._vignette = vignetteTexture();
        this._grain = grainTexture();
        const b = this._style.base;
        this._baseColor = new Gdk.RGBA({red: b.r, green: b.g, blue: b.b, alpha: 1});
        this._time = 0; // seconds of animation actually played
        this._last = 0; // frame clock time of the last drawn frame (µs)
        this._tickId = 0;
        this.play();
    }

    get playing() {
        return this._tickId !== 0;
    }

    play() {
        if (this._tickId)
            return;
        this._last = 0;
        this._tickId = this.add_tick_callback((_widget, clock) => {
            const now = clock.get_frame_time();
            if (this._last === 0)
                this._last = now;
            const delta = now - this._last;
            if (delta >= this._interval) {
                // Clamp big gaps (suspend, pause) so lights never jump.
                this._time += Math.min(delta, 250000) / 1e6;
                this._last = now;
                this.queue_draw();
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    pause() {
        if (!this._tickId)
            return;
        this.remove_tick_callback(this._tickId);
        this._tickId = 0;
    }

    vfunc_snapshot(snapshot) {
        const w = this.get_width();
        const h = this.get_height();
        if (w <= 0 || h <= 0)
            return;
        const t = this._time;
        const long = Math.max(w, h);

        snapshot.append_color(this._baseColor, rect(0, 0, w, h));

        for (const l of this._lights) {
            const k = t * l.s * Math.PI * 2;
            const cx = (l.x + Math.sin(k + l.p) * l.dx) * w;
            const cy = (l.y + Math.cos(k * 0.8 + l.p * 1.3) * l.dy) * h;
            const breathe = 1 + Math.sin(k * 1.7 + l.p) * 0.12;
            const r = l.r * long * breathe;
            snapshot.push_opacity(l.o * (0.85 + 0.15 * Math.sin(k * 1.3 + l.p * 2)));
            snapshot.append_texture(l.tex, rect(cx - r, cy - r, r * 2, r * 2));
            snapshot.pop();
        }

        snapshot.append_texture(this._vignette, rect(-w * 0.1, -h * 0.1, w * 1.2, h * 1.2));

        snapshot.push_repeat(rect(0, 0, w, h), null);
        snapshot.append_texture(this._grain, rect(0, 0, 128, 128));
        snapshot.pop();
    }
});
