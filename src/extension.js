// SPDX-License-Identifier: MIT

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    Axis, Side, clearCursor, crossingPath, describeSeam, findSeams, mapAcrossSeam, seamAt,
} from './seams.js';

// How long a barrier stays removed while the pointer goes through it.
const REARM_DELAY_MS = 50;

/**
 * Directions in which the barrier of a gate lets the pointer through.
 *
 * A Meta.Barrier lists the directions it allows, so blocking a crossing from
 * one side means allowing the opposite one. Mutter also treats a diagonal
 * motion as blocked when its component along the barrier is not listed, so
 * both directions parallel to the seam must be allowed as well.
 *
 * @param {string} axis
 * @param {string} fromSide
 * @returns {Meta.BarrierDirection}
 */
function passableDirections(axis, fromSide) {
    const {POSITIVE_X, NEGATIVE_X, POSITIVE_Y, NEGATIVE_Y} = Meta.BarrierDirection;

    if (axis === Axis.VERTICAL)
        return (fromSide === Side.BEFORE ? NEGATIVE_X : POSITIVE_X) | POSITIVE_Y | NEGATIVE_Y;

    return (fromSide === Side.BEFORE ? NEGATIVE_Y : POSITIVE_Y) | POSITIVE_X | NEGATIVE_X;
}

export default class SeamlessCursorExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._interfaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._seat = global.stage.context.get_backend().get_default_seat();
        this._gates = [];
        this._seams = [];
        this._dragging = false;
        this._removedHotCorners = false;

        this._connections = [
            [Main.layoutManager, Main.layoutManager.connect('monitors-changed', () => this._rebuild())],
            // GNOME rebuilds the hot corners before it emits monitors-changed,
            // so the seams have to be computed from the new layout here.
            [Main.layoutManager, Main.layoutManager.connect('hot-corners-changed', () => {
                this._seams = findSeams(this._currentMonitors());
                this._removeSeamHotCorners();
            })],
            [this._settings, this._settings.connect('changed', () => this._rebuild())],
            [global.display, global.display.connect('grab-op-begin', () => {
                this._dragging = true;
            })],
            [global.display, global.display.connect('grab-op-end', () => {
                this._dragging = false;
            })],
        ];

        this._rebuild();
    }

    disable() {
        for (const [object, id] of this._connections)
            object.disconnect(id);
        this._connections = [];

        this._destroyGates();
        this._restoreHotCorners();
        this._seams = [];
        this._seat = null;
        this._interfaceSettings = null;
        this._settings = null;
    }

    _rebuild() {
        this._destroyGates();

        this._mode = this._settings.get_string('mapping-mode');
        this._threshold = this._settings.get_int('pressure-threshold');
        this._warpWhileDragging = this._settings.get_boolean('warp-while-dragging');
        this._suppressHotCorners = this._settings.get_boolean('suppress-hot-corners');
        this._debug = this._settings.get_boolean('debug');

        // Each seam gets one gate per crossing direction.
        this._seams = findSeams(this._currentMonitors());
        for (const seam of this._seams) {
            this._log(describeSeam(seam));
            for (const fromSide of [Side.BEFORE, Side.AFTER]) {
                const gate = {seam, fromSide, barrier: null, signalIds: [], pressure: 0, rearmId: 0};
                this._arm(gate);
                this._gates.push(gate);
            }
        }

        if (this._suppressHotCorners)
            this._removeSeamHotCorners();
        else
            this._restoreHotCorners();
    }

    // GNOME adds a hot corner to every top corner that has no monitor beside
    // or above it. Where that corner lies on a seam, this extension leads the
    // pointer to the neighbour instead, and the hot corner barrier would both
    // block the crossing and open the overview. Remove those hot corners; the
    // array is indexed by monitor, so leave null in their place as GNOME does.
    _removeSeamHotCorners() {
        if (!this._suppressHotCorners)
            return;

        const rtl = Clutter.get_default_text_direction() === Clutter.TextDirection.RTL;
        const {hotCorners, monitors} = Main.layoutManager;

        hotCorners.forEach((corner, index) => {
            const monitor = monitors[index];
            if (!corner || !monitor)
                return;

            const x = rtl ? monitor.x + monitor.width : monitor.x;
            if (!seamAt(this._seams, x, monitor.y))
                return;

            this._log(`removing the hot corner of monitor #${index} at ${x},${monitor.y}`);
            corner.destroy();
            hotCorners[index] = null;
            this._removedHotCorners = true;
        });
    }

    _restoreHotCorners() {
        if (!this._removedHotCorners)
            return;

        this._removedHotCorners = false;
        Main.layoutManager._updateHotCorners();
    }

    _currentMonitors() {
        return Main.layoutManager.monitors.map(m => ({
            index: m.index,
            x: m.x,
            y: m.y,
            width: m.width,
            height: m.height,
        }));
    }

    _destroyGates() {
        for (const gate of this._gates) {
            if (gate.rearmId)
                GLib.source_remove(gate.rearmId);
            gate.rearmId = 0;
            this._disarm(gate);
        }
        this._gates = [];
    }

    _arm(gate) {
        const {seam, fromSide} = gate;
        const vertical = seam.axis === Axis.VERTICAL;

        gate.barrier = new Meta.Barrier({
            backend: global.backend,
            x1: vertical ? seam.position : seam.extent.start,
            x2: vertical ? seam.position : seam.extent.end,
            y1: vertical ? seam.extent.start : seam.position,
            y2: vertical ? seam.extent.end : seam.position,
            directions: passableDirections(seam.axis, fromSide),
        });
        gate.pressure = 0;
        gate.signalIds = [
            gate.barrier.connect('hit', (_barrier, event) => this._onHit(gate, event)),
            gate.barrier.connect('left', () => {
                gate.pressure = 0;
            }),
        ];
    }

    _disarm(gate) {
        if (!gate.barrier)
            return;

        for (const id of gate.signalIds)
            gate.barrier.disconnect(id);
        gate.signalIds = [];
        gate.barrier.destroy();
        gate.barrier = null;
    }

    _onHit(gate, event) {
        if (!gate.barrier)
            return;

        const vertical = gate.seam.axis === Axis.VERTICAL;
        let path = [];

        if (!this._dragging || this._warpWhileDragging) {
            if (this._threshold > 0) {
                gate.pressure += Math.abs(vertical ? event.dx : event.dy);
                if (gate.pressure < this._threshold)
                    return;
            }

            const along = vertical ? event.y : event.x;
            const target = clearCursor(gate.seam, gate.fromSide,
                mapAcrossSeam(gate.seam, along, gate.fromSide, this._mode),
                this._interfaceSettings.get_int('cursor-size'));
            path = crossingPath(gate.seam, along, gate.fromSide, target);
            this._log(`crossing from ${gate.fromSide} at ${event.x},${event.y} (motion ${event.dx},${event.dy}) ` +
                `to ${target.x},${target.y} on monitor #${target.monitorIndex} ` +
                `via ${path.map(p => `${p.x},${p.y}`).join(' -> ')}`);
        }

        // Mutter holds the pointer on the barrier line and blocks every motion
        // that crosses it, warps included, while release() races with new
        // pushes. Instead, remove this gate while the pointer goes through and
        // put it back shortly after. The gate for the opposite direction stays,
        // so the pointer cannot slip back; if the warp is lost, the next push
        // simply hits the re-armed gate again.
        this._disarm(gate);
        for (const point of path)
            this._seat.warp_pointer(point.x, point.y);

        gate.rearmId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, REARM_DELAY_MS, () => {
            gate.rearmId = 0;
            this._arm(gate);
            return GLib.SOURCE_REMOVE;
        });
    }

    _log(message) {
        if (this._debug)
            console.log(`[${this.metadata.uuid}] ${message}`);
    }
}
