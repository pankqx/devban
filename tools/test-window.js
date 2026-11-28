#!/usr/bin/env -S gjs -m
// A plain window for testing: tools/test-window.js [--maximize] [--title T]
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

const args = System.programArgs;
const title = args.includes('--title') ? args[args.indexOf('--title') + 1] : 'Test window';
const app = new Gtk.Application({application_id: 'local.devban.TestWindow', flags: 32 /* NON_UNIQUE */});
app.connect('activate', () => {
    const win = new Gtk.ApplicationWindow({application: app, title, default_width: 480, default_height: 300});
    win.set_child(new Gtk.Label({label: title}));
    if (args.includes('--maximize'))
        win.maximize();
    win.present();
});
app.run([]);
