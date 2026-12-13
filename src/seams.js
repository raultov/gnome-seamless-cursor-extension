// SPDX-License-Identifier: MIT
//
// Pure geometry for proportional pointer crossing between monitors.
// This module must not import any GObject introspection module so it can be
// unit tested outside GNOME Shell.

/**
 * @typedef {object} MonitorRect
 * @property {number} index  Monitor index as reported by GNOME Shell.
 * @property {number} x      Left edge in logical (stage) pixels.
 * @property {number} y      Top edge in logical (stage) pixels.
 * @property {number} width  Width in logical pixels.
 * @property {number} height Height in logical pixels.
 */

/**
 * @typedef {object} Range
 * @property {number} start Inclusive start.
 * @property {number} end   Exclusive end.
 */

/**
 * A seam is a straight line shared by monitors on both of its sides.
 *
 * A vertical seam is the line `x = position`: `before` holds the monitors on
 * its left and `after` the monitors on its right. A horizontal seam is the
 * line `y = position`: `before` holds the monitors above it and `after` the
 * monitors below it.
 *
 * @typedef {object} Seam
 * @property {string} axis              One of {@link Axis}.
 * @property {number} position          Coordinate of the line.
 * @property {MonitorRect[]} before     Monitors before the line.
 * @property {MonitorRect[]} after      Monitors after the line.
 * @property {Range} beforeRange        Span of `before` along the line.
 * @property {Range} afterRange         Span of `after` along the line.
 * @property {Range} extent             Span covered by both sides.
 */

export const Axis = Object.freeze({
    VERTICAL: 'vertical',
    HORIZONTAL: 'horizontal',
});

export const Side = Object.freeze({
    BEFORE: 'before',
    AFTER: 'after',
});

export const MappingMode = Object.freeze({
    /** Map the position proportionally: top to top, bottom to bottom. */
    PROPORTIONAL: 'proportional',
    /** Keep the position and only redirect it where the edges do not overlap. */
    CLAMP: 'clamp',
});

/**
 * Span of a monitor along a seam of the given axis.
 *
 * @param {MonitorRect} monitor
 * @param {string} axis
 * @returns {Range}
 */
function alongRange(monitor, axis) {
    return axis === Axis.VERTICAL
        ? {start: monitor.y, end: monitor.y + monitor.height}
        : {start: monitor.x, end: monitor.x + monitor.width};
}

/**
 * Span of a monitor across a seam of the given axis.
 *
 * @param {MonitorRect} monitor
 * @param {string} axis
 * @returns {Range}
 */
function acrossRange(monitor, axis) {
    return axis === Axis.VERTICAL
        ? {start: monitor.x, end: monitor.x + monitor.width}
        : {start: monitor.y, end: monitor.y + monitor.height};
}

/**
 * @param {Range} a
 * @param {Range} b
 * @returns {number}
 */
function overlapLength(a, b) {
    return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
}

/**
 * @param {Range[]} ranges
 * @returns {Range}
 */
function unionRange(ranges) {
    return {
        start: Math.min(...ranges.map(r => r.start)),
        end: Math.max(...ranges.map(r => r.end)),
    };
}

/**
 * Find every seam between monitors whose edges touch along a line with a
 * positive overlap. Monitors that only meet at a corner are not connected.
 *
 * @param {MonitorRect[]} monitors
 * @returns {Seam[]} Seams sorted by axis and position.
 */
export function findSeams(monitors) {
    const seams = [];

    for (const axis of [Axis.VERTICAL, Axis.HORIZONTAL]) {
        const lines = new Map();
        const line = position => {
            if (!lines.has(position))
                lines.set(position, {before: [], after: []});
            return lines.get(position);
        };

        for (const monitor of monitors) {
            const across = acrossRange(monitor, axis);
            line(across.end).before.push(monitor);
            line(across.start).after.push(monitor);
        }

        for (const [position, sides] of lines) {
            const touches = (monitor, others) => others.some(other =>
                overlapLength(alongRange(monitor, axis), alongRange(other, axis)) > 0);
            const byStart = (a, b) => alongRange(a, axis).start - alongRange(b, axis).start;

            const before = sides.before.filter(m => touches(m, sides.after)).sort(byStart);
            const after = sides.after.filter(m => touches(m, sides.before)).sort(byStart);
            if (before.length === 0 || after.length === 0)
                continue;

            const beforeRange = unionRange(before.map(m => alongRange(m, axis)));
            const afterRange = unionRange(after.map(m => alongRange(m, axis)));

            seams.push({
                axis,
                position,
                before,
                after,
                beforeRange,
                afterRange,
                extent: unionRange([beforeRange, afterRange]),
            });
        }
    }

    return seams.sort((a, b) => a.axis.localeCompare(b.axis) || a.position - b.position);
}

/**
 * Compute where the pointer should land after crossing a seam.
 *
 * @param {Seam} seam
 * @param {number} along     Pointer position along the seam (y for a
 *                           vertical seam, x for a horizontal one).
 * @param {string} fromSide  Side the pointer comes from, one of {@link Side}.
 * @param {string} [mode]    One of {@link MappingMode}.
 * @returns {{x: number, y: number, monitorIndex: number}} Target in logical
 *          pixels inside the destination monitor, one pixel away from the
 *          seam line. Mutter clamps a blocked pointer exactly onto a barrier
 *          line and keeps blocking it there, so the target must not lie on it.
 */
export function mapAcrossSeam(seam, along, fromSide, mode = MappingMode.PROPORTIONAL) {
    const fromBefore = fromSide === Side.BEFORE;
    const source = fromBefore ? seam.beforeRange : seam.afterRange;
    const destination = fromBefore ? seam.afterRange : seam.beforeRange;
    const candidates = fromBefore ? seam.after : seam.before;

    let target = along;
    if (mode === MappingMode.PROPORTIONAL) {
        const sourceLength = source.end - source.start;
        const ratio = sourceLength > 0 ? (along - source.start) / sourceLength : 0;
        target = destination.start + ratio * (destination.end - destination.start);
    }

    // Snap onto the closest destination monitor, which also handles gaps
    // between monitors that share the same side of the seam.
    let best = null;
    for (const monitor of candidates) {
        const range = alongRange(monitor, seam.axis);
        const clamped = Math.min(Math.max(target, range.start), range.end - 1);
        const distance = Math.abs(clamped - target);
        if (best === null || distance < best.distance)
            best = {monitor, along: clamped, distance};
    }

    const alongPixel = Math.floor(best.along);
    const across = acrossRange(best.monitor, seam.axis);
    const acrossPixel = fromBefore
        ? Math.min(seam.position + 1, across.end - 1)
        : Math.max(seam.position - 1, across.start);

    return seam.axis === Axis.VERTICAL
        ? {x: acrossPixel, y: alongPixel, monitorIndex: best.monitor.index}
        : {x: alongPixel, y: acrossPixel, monitorIndex: best.monitor.index};
}

/**
 * Move a crossing target further into the destination so the whole cursor
 * image is drawn there.
 *
 * The pointer position is the hotspot at the top-left tip of the arrow, and
 * the image extends to the right of it and below it. After crossing to the
 * left or upwards, a target right next to the seam leaves most of the image on
 * the monitor the pointer is leaving, so the change of height looks like a
 * jump on that monitor. Crossings to the right or downwards already draw the
 * image on the destination.
 *
 * @param {Seam} seam
 * @param {string} fromSide  Side the pointer comes from, one of {@link Side}.
 * @param {{x: number, y: number, monitorIndex: number}} target  Result of
 *        {@link mapAcrossSeam}.
 * @param {number} cursorSize  Cursor size in logical pixels.
 * @returns {{x: number, y: number, monitorIndex: number}}
 */
export function clearCursor(seam, fromSide, target, cursorSize) {
    if (fromSide === Side.BEFORE || cursorSize <= 0)
        return target;

    const monitor = seam.before.find(m => m.index === target.monitorIndex) ?? seam.before[0];
    const across = Math.max(acrossRange(monitor, seam.axis).start, seam.position - cursorSize);

    return seam.axis === Axis.VERTICAL ? {...target, x: across} : {...target, y: across};
}

/**
 * Points to warp the pointer through, from where it met a seam to its target.
 *
 * Mutter applies every pointer barrier to warps, and blocks a diagonal motion
 * at any barrier that does not allow both of its components. A single diagonal
 * warp can therefore be stopped by unrelated barriers on the way (GNOME's hot
 * corners, the top bar, docks). The path uses straight moves instead: it
 * crosses the seam where the pointer met it, as GNOME would, and then slides
 * along the destination edge. When the destination has no pixels at that
 * height it slides along the seam line first and crosses at the target height.
 *
 * @param {Seam} seam
 * @param {number} along     Pointer position along the seam when it hit it.
 * @param {string} fromSide  Side the pointer comes from, one of {@link Side}.
 * @param {{x: number, y: number}} target  Result of {@link mapAcrossSeam}.
 * @returns {{x: number, y: number}[]} Points to warp to, in order. The last
 *          one is the target.
 */
export function crossingPath(seam, along, fromSide, target) {
    const vertical = seam.axis === Axis.VERTICAL;
    const destination = fromSide === Side.BEFORE ? seam.after : seam.before;
    const point = (across, alongValue) => vertical ? {x: across, y: alongValue} : {x: alongValue, y: across};
    const covers = (monitors, value) => monitors.some(monitor => {
        const range = alongRange(monitor, seam.axis);
        return value >= range.start && value < range.end;
    });

    const sourceAlong = Math.floor(along);
    const targetAlong = vertical ? target.y : target.x;
    const targetAcross = vertical ? target.x : target.y;
    const end = point(targetAcross, targetAlong);

    if (sourceAlong === targetAlong)
        return [end];

    if (covers(destination, sourceAlong))
        return [point(targetAcross, sourceAlong), end];

    // The seam line itself belongs to the monitors after it.
    if (covers(seam.after, targetAlong))
        return [point(seam.position, targetAlong), end];

    return [end];
}

/**
 * Find the seam that a point lies on, if any.
 *
 * @param {Seam[]} seams
 * @param {number} x
 * @param {number} y
 * @returns {Seam|null}
 */
export function seamAt(seams, x, y) {
    return seams.find(seam => seam.axis === Axis.VERTICAL
        ? x === seam.position && y >= seam.extent.start && y < seam.extent.end
        : y === seam.position && x >= seam.extent.start && x < seam.extent.end) ?? null;
}

/**
 * Human readable description of a seam, used for debug logging.
 *
 * @param {Seam} seam
 * @returns {string}
 */
export function describeSeam(seam) {
    const coordinate = seam.axis === Axis.VERTICAL ? 'x' : 'y';
    const list = monitors => monitors.map(m => `#${m.index}`).join(',');
    return `${seam.axis} seam at ${coordinate}=${seam.position}: ` +
        `[${list(seam.before)}] ${seam.beforeRange.start}-${seam.beforeRange.end} <-> ` +
        `[${list(seam.after)}] ${seam.afterRange.start}-${seam.afterRange.end}`;
}
