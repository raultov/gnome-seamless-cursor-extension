// SPDX-License-Identifier: MIT

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const MAPPING_MODES = [
    {
        id: 'proportional',
        title: 'Proportional',
        subtitle: 'Top edge to top edge, middle to middle, bottom to bottom',
    },
    {
        id: 'clamp',
        title: 'Nearest point',
        subtitle: 'Keep the pointer height; only redirect it where the edges do not overlap',
    },
];

export default class SeamlessCursorPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({
            title: 'Crossing between monitors',
            description: 'How the pointer moves between monitors of different sizes',
        });
        page.add(group);

        const modeRow = new Adw.ComboRow({
            title: 'Mapping',
            model: Gtk.StringList.new(MAPPING_MODES.map(mode => mode.title)),
        });
        const syncModeRow = () => {
            const index = MAPPING_MODES.findIndex(mode => mode.id === settings.get_string('mapping-mode'));
            modeRow.selected = Math.max(0, index);
            modeRow.subtitle = MAPPING_MODES[modeRow.selected].subtitle;
        };
        syncModeRow();
        modeRow.connect('notify::selected', () => {
            const mode = MAPPING_MODES[modeRow.selected];
            modeRow.subtitle = mode.subtitle;
            if (settings.get_string('mapping-mode') !== mode.id)
                settings.set_string('mapping-mode', mode.id);
        });
        settings.connect('changed::mapping-mode', syncModeRow);
        group.add(modeRow);

        const pressureRow = new Adw.SpinRow({
            title: 'Edge resistance',
            subtitle: 'Pixels to push against the edge before crossing (0 crosses immediately)',
            adjustment: new Gtk.Adjustment({
                lower: 0,
                upper: 500,
                step_increment: 5,
                page_increment: 50,
            }),
        });
        settings.bind('pressure-threshold', pressureRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        group.add(pressureRow);

        const dragRow = new Adw.SwitchRow({
            title: 'Remap while dragging windows',
            subtitle: 'When off, dragged windows cross the edge the way GNOME normally does',
        });
        settings.bind('warp-while-dragging', dragRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(dragRow);

        const hotCornerRow = new Adw.SwitchRow({
            title: 'Remove hot corners on shared edges',
            subtitle: 'A top corner that now leads to another monitor no longer opens the overview',
        });
        settings.bind('suppress-hot-corners', hotCornerRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(hotCornerRow);

        const advancedGroup = new Adw.PreferencesGroup({title: 'Troubleshooting'});
        page.add(advancedGroup);

        const debugRow = new Adw.SwitchRow({
            title: 'Debug logging',
            subtitle: 'Log detected seams and every crossing to the system journal',
        });
        settings.bind('debug', debugRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        advancedGroup.add(debugRow);

        window.add(page);
    }
}
