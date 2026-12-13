// SPDX-License-Identifier: MIT
//
// Test harness loaded next to the real extension inside a headless GNOME
// Shell started by tests/integration/run.sh. It moves a virtual pointer across
// the seam between two virtual monitors and prints one "MSTEST" line per
// check, then terminates the shell.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// UUID of the extension under test, read from src/metadata.json by run.sh.
const UNDER_TEST = GLib.getenv('MSTEST_UUID');
const STEP_PIXELS = 4;
const STEP_DELAY_MS = 4;
const FAST_STEP_DELAY_MS = 1;
const SETTLE_MS = 250;

const sleep = ms => new Promise(resolve => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    });
});

function report(line) {
    // printerr goes straight to the shell's stderr, which run.sh captures.
    printerr(`MSTEST ${line}`);
}

export default class HarnessExtension extends Extension {
    enable() {
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2000, () => {
            this._timeoutId = 0;
            this._run().catch(error => {
                report(`ERROR ${error}\n${error.stack}`);
                global.context.terminate();
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    disable() {
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = 0;
    }

    async _move(device, seat, from, dx, dy, distance, delay = STEP_DELAY_MS) {
        // Mutter applies pointer barriers to warps too, so lift the gates of
        // the extension under test while the pointer is put in place.
        const underTest = Main.extensionManager.lookup(UNDER_TEST)?.stateObj;
        const gatesActive = Boolean(underTest?._gates?.length);
        if (gatesActive)
            underTest._destroyGates();
        // Straight moves only: Mutter blocks a diagonal warp at any barrier
        // on the way, such as GNOME's hot corners.
        seat.warp_pointer(global.get_pointer()[0], from[1]);
        seat.warp_pointer(from[0], from[1]);
        await sleep(SETTLE_MS);
        if (gatesActive) {
            underTest._rebuild();
            await sleep(SETTLE_MS);
        }

        const steps = Math.ceil(distance / STEP_PIXELS);
        for (let i = 0; i < steps; i++) {
            device.notify_relative_motion(GLib.get_monotonic_time(), dx * STEP_PIXELS, dy * STEP_PIXELS);
            // eslint-disable-next-line no-await-in-loop
            await sleep(delay);
        }
        await sleep(SETTLE_MS);

        const [x, y] = global.get_pointer();
        return [x, y];
    }

    _check(name, got, expect) {
        const ok = expect(got);
        this._results.push(ok);
        const overview = Main.overview.visible ? ' (overview open)' : '';
        report(`${ok ? 'PASS' : 'FAIL'} ${name}: pointer at ${got[0]},${got[1]}${overview}`);
    }

    // Opens the preferences window the way GNOME Settings does and waits for
    // it to appear. JS errors in prefs.js show up as "JS ERROR" in the log.
    async _checkPreferences() {
        const opened = Main.extensionManager.openExtensionPrefs(UNDER_TEST, '', {});
        let window = null;
        for (let attempt = 0; opened && !window && attempt < 50; attempt++) {
            // eslint-disable-next-line no-await-in-loop
            await sleep(200);
            window = global.get_window_actors()
                .map(actor => actor.meta_window)
                .find(w => w.get_title()?.includes(GLib.getenv('MSTEST_NAME')));
        }

        const ok = Boolean(window);
        this._results.push(ok);
        report(`${ok ? 'PASS' : 'FAIL'} preferences window opens: ${window ? `"${window.get_title()}"` : 'not found'}`);
        window?.delete(global.get_current_time());
        await sleep(SETTLE_MS);
    }

    _assert(name, ok, detail) {
        this._results.push(ok);
        report(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`);
    }

    // Layouts arranged by run.sh, see MSTEST_LAYOUT there.
    _layoutMatches(tall, short) {
        switch (GLib.getenv('MSTEST_LAYOUT')) {
        case 'short-left':
            return short.x === 0 && short.y === 0 && tall.x === 1920 && tall.y === 0;
        case 'short-left-offset':
            return short.x === 0 && short.y === 162 && tall.x === 1920 && tall.y === 0;
        default:
            return short.y === 0 && tall.y === 0;
        }
    }

    // run.sh may rearrange the monitors after startup, so wait until the
    // layout it asked for is in place.
    async _waitForLayout() {
        for (let attempt = 0; attempt < 75; attempt++) {
            const tall = Main.layoutManager.monitors.find(m => m.width === 3440 && m.height === 1440);
            const short = Main.layoutManager.monitors.find(m => m.width === 1920 && m.height === 1080);
            if (tall && short && this._layoutMatches(tall, short))
                return {tall, short};
            // eslint-disable-next-line no-await-in-loop
            await sleep(200);
        }

        throw new Error(`the expected monitor layout (${GLib.getenv('MSTEST_LAYOUT')}) never appeared`);
    }

    async _run() {
        this._results = [];

        const {tall, short} = await this._waitForLayout();
        await sleep(SETTLE_MS);

        const monitors = Main.layoutManager.monitors.map(m => `#${m.index} ${m.x},${m.y} ${m.width}x${m.height}`);
        report(`INFO monitors: ${monitors.join(' | ')} (primary #${Main.layoutManager.primaryIndex})`);

        const shortOnLeft = short.x < tall.x;
        const seamX = shortOnLeft ? tall.x : short.x;
        const toShort = shortOnLeft ? -1 : 1;
        report(`INFO seam at x=${seamX}, short monitor on the ${shortOnLeft ? 'left' : 'right'}`);

        const onMonitor = monitor => ([x, y]) =>
            x >= monitor.x && x < monitor.x + monitor.width && y >= monitor.y && y < monitor.y + monitor.height;
        const onTall = onMonitor(tall);
        const onShort = onMonitor(short);
        const fromTall = y => [seamX - 20 * toShort, y];
        const fromShort = y => [seamX + 20 * toShort, y];

        // Expected landing heights, computed from the layout under test.
        const range = m => ({start: m.y, end: m.y + m.height});
        const proportional = (y, from, to) =>
            Math.floor(to.start + (y - from.start) * (to.end - to.start) / (from.end - from.start));
        const tallToShort = y => proportional(y, range(tall), range(short));
        const shortToTall = y => proportional(y, range(short), range(tall));
        const tallMiddle = tall.y + 720;
        const shortMiddle = short.y + 540;
        const belowShort = tall.y + tall.height - 50;
        const lastShortRow = short.y + short.height - 1;
        const topRow = tall.y + 5;

        const underTest = Main.extensionManager.lookup(UNDER_TEST);
        report(`INFO extension state: ${underTest?.state}, dragging=${underTest?.stateObj?._dragging}`);
        const settings = underTest.stateObj.getSettings();
        settings.set_boolean('debug', true);

        // GNOME opens the overview at session start; on a slow machine it can
        // still be open here. Close it so the checks below only see what the
        // extension does.
        report(`INFO overview visible at start: ${Main.overview.visible}, pointer at ${global.get_pointer().slice(0, 2)}`);
        for (let attempt = 0; Main.overview.visible && attempt < 50; attempt++) {
            Main.overview.hide();
            // eslint-disable-next-line no-await-in-loop
            await sleep(200);
        }
        if (Main.overview.visible)
            throw new Error('the overview did not close');
        const seat = global.stage.context.get_backend().get_default_seat();
        const device = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        await sleep(SETTLE_MS);
        report(`INFO after creating the virtual pointer: overview=${Main.overview.visible}, pointer at ${global.get_pointer().slice(0, 2)}`);

        const seamHotCorners = () => Main.layoutManager.hotCorners.filter(c => c && c._x === seamX).length;
        this._assert('no GNOME hot corner left on the seam', seamHotCorners() === 0,
            `${seamHotCorners()} on the seam, ${Main.layoutManager.hotCorners.filter(Boolean).length} in total`);

        this._check('short -> tall keeps the middle in the middle',
            await this._move(device, seat, fromShort(shortMiddle), -toShort, 0, 40),
            p => onTall(p) && p[1] === shortToTall(shortMiddle));

        this._check('tall -> short from the middle',
            await this._move(device, seat, fromTall(tallMiddle), toShort, 0, 40),
            p => onShort(p) && p[1] === tallToShort(tallMiddle));

        // The arrow image is drawn to the right of the pointer position, so a
        // crossing to the left must land at least one cursor width inside.
        const cursorSize = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).get_int('cursor-size');
        const leftward = toShort === -1;
        this._check(leftward
            ? `crossing to the left lands the whole ${cursorSize} px cursor on the destination`
            : 'crossing to the right lands next to the seam',
        await this._move(device, seat, fromTall(tallMiddle), toShort, 0, 24),
        p => onShort(p) && (leftward ? seamX - p[0] >= cursorSize : p[0] - seamX >= 1));

        this._check('tall -> short from the area with no neighbour',
            await this._move(device, seat, fromTall(belowShort), toShort, 0, 40),
            p => onShort(p) && p[1] === tallToShort(belowShort));

        this._check('tall -> short from the bottom row',
            await this._move(device, seat, fromTall(tall.y + tall.height - 1), toShort, 0, 40),
            p => onShort(p) && p[1] === lastShortRow);

        // Pushing hard into the top corner used to hit GNOME's hot corner.
        // GNOME also keeps the pointer inside the top bar of the primary
        // monitor at its right edge, on purpose; that is not remapped.
        const topBarBarrier = Main.layoutManager.primaryMonitor === tall && toShort === 1;
        this._check(topBarBarrier
            ? 'tall -> short from the top corner stays in GNOME\'s top bar (by design)'
            : 'tall -> short from the top corner, pushing hard',
        await this._move(device, seat, fromTall(topRow), toShort, 0, 200),
        p => topBarBarrier ? onTall(p) || p[0] === seamX : onShort(p) && p[1] === tallToShort(topRow));
        this._assert('the overview stays closed', !Main.overview.visible, `visible=${Main.overview.visible}`);
        if (Main.overview.visible)
            Main.overview.hide();

        this._check('fast pushes against the edge cross once and keep going',
            await this._move(device, seat, fromTall(belowShort), toShort, 0, 120, FAST_STEP_DELAY_MS),
            p => onShort(p) && p[1] === tallToShort(belowShort) && Math.abs(p[0] - seamX) > 40);

        // Crosses at the tall middle after 5 steps, then 10 more steps down.
        this._check('diagonal motion crosses once and keeps its direction',
            await this._move(device, seat, fromTall(tallMiddle - 20), toShort, 1, 60),
            p => onShort(p) && Math.abs(p[1] - (tallToShort(tallMiddle) + 40)) <= 10);

        const backAndForth = short.y + 300;
        this._check('crossing back and forth returns to the same height',
            await this._move(device, seat, fromShort(backAndForth), -toShort, 0, 40),
            p => onTall(p) && p[1] === shortToTall(backAndForth));
        this._check('... and back again',
            await this._move(device, seat, [global.get_pointer()[0], shortToTall(backAndForth)], toShort, 0, 60),
            p => onShort(p) && Math.abs(p[1] - backAndForth) <= 1);

        this._check('vertical movement along the seam is not blocked',
            await this._move(device, seat, [seamX - 5 * toShort, 100], 0, 1, 200),
            p => onTall(p) && p[1] > 250);

        settings.set_string('mapping-mode', 'clamp');
        await sleep(SETTLE_MS);
        this._check('clamp mode keeps the height where edges overlap',
            await this._move(device, seat, fromTall(short.y + 338), toShort, 0, 40),
            p => onShort(p) && p[1] === short.y + 338);
        this._check('clamp mode snaps to the nearest point elsewhere',
            await this._move(device, seat, fromTall(belowShort), toShort, 0, 40),
            p => onShort(p) && p[1] === lastShortRow);
        settings.reset('mapping-mode');

        settings.set_int('pressure-threshold', 100);
        await sleep(SETTLE_MS);
        // A held pointer rests exactly on the seam line.
        this._check('edge resistance holds the pointer below the threshold',
            await this._move(device, seat, fromTall(tallMiddle), toShort, 0, 60),
            p => onTall(p) || p[0] === seamX);
        this._check('edge resistance lets the pointer cross above the threshold',
            await this._move(device, seat, fromTall(tallMiddle), toShort, 0, 200),
            p => onShort(p) && p[1] === tallToShort(tallMiddle));
        settings.reset('pressure-threshold');

        await this._checkPreferences();

        const gnomeHadSeamCorner = GLib.getenv('MSTEST_LAYOUT') === 'short-left-offset';
        Main.extensionManager.disableExtension(UNDER_TEST);
        await sleep(SETTLE_MS);
        if (gnomeHadSeamCorner) {
            this._assert('disabling the extension restores GNOME\'s hot corner', seamHotCorners() === 1,
                `${seamHotCorners()} on the seam`);
        }
        this._check('control: without the extension the pointer gets stuck',
            await this._move(device, seat, fromTall(belowShort), toShort, 0, 40),
            p => onTall(p));

        const failed = this._results.filter(ok => !ok).length;
        report(`DONE passed=${this._results.length - failed} failed=${failed}`);
        global.context.terminate();
    }
}
