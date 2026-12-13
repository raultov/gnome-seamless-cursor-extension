// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {
    Axis, MappingMode, Side, clearCursor, crossingPath, describeSeam, findSeams, mapAcrossSeam, seamAt,
} from '../../src/seams.js';

const monitor = (index, x, y, width, height) => ({index, x, y, width, height});

// 24" 1080p on the left, 34" 3440x1440 ultrawide on the right, top aligned.
const FHD_LEFT = monitor(0, 0, 0, 1920, 1080);
const UW_RIGHT = monitor(1, 1920, 0, 3440, 1440);

describe('findSeams', () => {
    it('returns nothing for a single monitor', () => {
        assert.deepEqual(findSeams([FHD_LEFT]), []);
    });

    it('finds one vertical seam between two monitors side by side', () => {
        const seams = findSeams([FHD_LEFT, UW_RIGHT]);

        assert.equal(seams.length, 1);
        const [seam] = seams;
        assert.equal(seam.axis, Axis.VERTICAL);
        assert.equal(seam.position, 1920);
        assert.deepEqual(seam.before.map(m => m.index), [0]);
        assert.deepEqual(seam.after.map(m => m.index), [1]);
        assert.deepEqual(seam.beforeRange, {start: 0, end: 1080});
        assert.deepEqual(seam.afterRange, {start: 0, end: 1440});
        assert.deepEqual(seam.extent, {start: 0, end: 1440});
    });

    it('does not depend on the order of the monitors', () => {
        assert.deepEqual(findSeams([UW_RIGHT, FHD_LEFT]), findSeams([FHD_LEFT, UW_RIGHT]));
    });

    it('finds a horizontal seam for stacked monitors', () => {
        const top = monitor(0, 0, 0, 2560, 1440);
        const bottom = monitor(1, 320, 1440, 1920, 1080);
        const seams = findSeams([top, bottom]);

        assert.equal(seams.length, 1);
        assert.equal(seams[0].axis, Axis.HORIZONTAL);
        assert.equal(seams[0].position, 1440);
        assert.deepEqual(seams[0].beforeRange, {start: 0, end: 2560});
        assert.deepEqual(seams[0].afterRange, {start: 320, end: 2240});
    });

    it('ignores monitors that only touch at a corner', () => {
        const a = monitor(0, 0, 0, 1920, 1080);
        const b = monitor(1, 1920, 1080, 1920, 1080);

        assert.deepEqual(findSeams([a, b]), []);
    });

    it('groups several monitors sharing the same side of a seam', () => {
        const upperLeft = monitor(0, 0, 0, 1920, 1080);
        const lowerLeft = monitor(1, 0, 1080, 1920, 1080);
        const tallRight = monitor(2, 1920, 0, 3440, 1440);
        const seams = findSeams([upperLeft, lowerLeft, tallRight]);

        const vertical = seams.filter(s => s.axis === Axis.VERTICAL);
        assert.equal(vertical.length, 1);
        assert.deepEqual(vertical[0].before.map(m => m.index), [0, 1]);
        assert.deepEqual(vertical[0].beforeRange, {start: 0, end: 2160});
        assert.deepEqual(vertical[0].afterRange, {start: 0, end: 1440});

        // The two left monitors are also stacked on top of each other.
        const horizontal = seams.filter(s => s.axis === Axis.HORIZONTAL);
        assert.equal(horizontal.length, 1);
        assert.equal(horizontal[0].position, 1080);
    });

    it('finds two seams for three monitors in a row', () => {
        const seams = findSeams([
            monitor(0, 0, 0, 1920, 1080),
            monitor(1, 1920, 0, 3440, 1440),
            monitor(2, 5360, 0, 1080, 1920),
        ]);

        assert.deepEqual(seams.map(s => [s.axis, s.position]), [
            [Axis.VERTICAL, 1920],
            [Axis.VERTICAL, 5360],
        ]);
    });
});

describe('mapAcrossSeam (proportional)', () => {
    const [seam] = findSeams([FHD_LEFT, UW_RIGHT]);

    it('maps the middle of the short monitor to the middle of the tall one', () => {
        assert.deepEqual(mapAcrossSeam(seam, 540, Side.BEFORE), {x: 1921, y: 720, monitorIndex: 1});
    });

    it('maps the top and bottom edges onto each other', () => {
        assert.deepEqual(mapAcrossSeam(seam, 0, Side.AFTER), {x: 1919, y: 0, monitorIndex: 0});
        assert.deepEqual(mapAcrossSeam(seam, 1439, Side.AFTER), {x: 1919, y: 1079, monitorIndex: 0});
        assert.deepEqual(mapAcrossSeam(seam, 1079, Side.BEFORE), {x: 1921, y: 1438, monitorIndex: 1});
    });

    it('maps the part of the tall edge that has no neighbour', () => {
        assert.deepEqual(mapAcrossSeam(seam, 1200, Side.AFTER), {x: 1919, y: 900, monitorIndex: 0});
    });

    it('accepts fractional pointer coordinates', () => {
        assert.deepEqual(mapAcrossSeam(seam, 1000.75, Side.AFTER), {x: 1919, y: 750, monitorIndex: 0});
    });

    it('returns to the same place after crossing back and forth', () => {
        for (let y = 0; y < 1440; y += 7) {
            const there = mapAcrossSeam(seam, y, Side.AFTER);
            const back = mapAcrossSeam(seam, there.y, Side.BEFORE);
            assert.ok(Math.abs(back.y - y) <= 2, `y=${y} came back as ${back.y}`);
        }
    });

    it('maps between monitors that are not top aligned', () => {
        const [offset] = findSeams([monitor(0, 0, 162, 1920, 1080), UW_RIGHT]);

        assert.deepEqual(offset.beforeRange, {start: 162, end: 1242});
        assert.deepEqual(mapAcrossSeam(offset, 0, Side.AFTER), {x: 1919, y: 162, monitorIndex: 0});
        assert.deepEqual(mapAcrossSeam(offset, 720, Side.AFTER), {x: 1919, y: 702, monitorIndex: 0});
        assert.deepEqual(mapAcrossSeam(offset, 702, Side.BEFORE), {x: 1921, y: 720, monitorIndex: 1});
        assert.deepEqual(mapAcrossSeam(offset, 1439, Side.AFTER), {x: 1919, y: 1241, monitorIndex: 0});
    });

    it('maps along the x axis for a horizontal seam', () => {
        const [horizontal] = findSeams([monitor(0, 0, 0, 2560, 1440), monitor(1, 320, 1440, 1920, 1080)]);

        assert.deepEqual(mapAcrossSeam(horizontal, 1280, Side.BEFORE), {x: 1280, y: 1441, monitorIndex: 1});
        assert.deepEqual(mapAcrossSeam(horizontal, 320, Side.AFTER), {x: 0, y: 1439, monitorIndex: 0});
    });

    it('snaps to the nearest monitor when the target falls in a gap', () => {
        const [gapSeam] = findSeams([
            monitor(0, 0, 0, 1920, 1000),
            monitor(1, 0, 1400, 1920, 1000),
            monitor(2, 1920, 0, 2560, 2400),
        ]).filter(s => s.axis === Axis.VERTICAL);

        // 1100 is in the gap between y=1000 and y=1400; the closest monitor is the upper one.
        assert.deepEqual(mapAcrossSeam(gapSeam, 1100, Side.AFTER), {x: 1919, y: 999, monitorIndex: 0});
        assert.deepEqual(mapAcrossSeam(gapSeam, 1350, Side.AFTER), {x: 1919, y: 1400, monitorIndex: 1});
    });
});

describe('mapAcrossSeam (clamp)', () => {
    const [seam] = findSeams([FHD_LEFT, UW_RIGHT]);

    it('keeps the position where both edges overlap', () => {
        assert.deepEqual(mapAcrossSeam(seam, 500, Side.AFTER, MappingMode.CLAMP), {x: 1919, y: 500, monitorIndex: 0});
        assert.deepEqual(mapAcrossSeam(seam, 500, Side.BEFORE, MappingMode.CLAMP), {x: 1921, y: 500, monitorIndex: 1});
    });

    it('moves the pointer to the nearest point where there is no neighbour', () => {
        assert.deepEqual(mapAcrossSeam(seam, 1300, Side.AFTER, MappingMode.CLAMP), {x: 1919, y: 1079, monitorIndex: 0});
    });
});

describe('crossingPath', () => {
    // The 1080p monitor sits 162 px lower than the top of the ultrawide.
    const [seam] = findSeams([monitor(0, 0, 162, 1920, 1080), UW_RIGHT]);
    const pathFor = (along, fromSide) =>
        crossingPath(seam, along, fromSide, mapAcrossSeam(seam, along, fromSide));

    it('crosses at the source height and then slides along the destination edge', () => {
        assert.deepEqual(pathFor(720, Side.AFTER), [{x: 1919, y: 720}, {x: 1919, y: 702}]);
        assert.deepEqual(pathFor(400, Side.BEFORE), [{x: 1921, y: 400}, {x: 1921, y: 317}]);
    });

    it('slides along the seam line first when the destination has no pixels at the source height', () => {
        // Top and bottom of the ultrawide have no neighbour on the left.
        assert.deepEqual(pathFor(10, Side.AFTER), [{x: 1920, y: 169}, {x: 1919, y: 169}]);
        assert.deepEqual(pathFor(1300, Side.AFTER), [{x: 1920, y: 1137}, {x: 1919, y: 1137}]);
    });

    it('moves straight across when the height does not change', () => {
        const [aligned] = findSeams([FHD_LEFT, UW_RIGHT]);
        const target = mapAcrossSeam(aligned, 500, Side.AFTER, MappingMode.CLAMP);

        assert.deepEqual(crossingPath(aligned, 500, Side.AFTER, target), [{x: 1919, y: 500}]);
    });

    it('only uses straight moves', () => {
        for (const [along, side] of [[10, Side.AFTER], [720, Side.AFTER], [1300, Side.AFTER], [400, Side.BEFORE]]) {
            const start = {x: seam.position, y: along};
            const points = [start, ...pathFor(along, side)];
            for (let i = 1; i < points.length; i++) {
                const straight = points[i].x === points[i - 1].x || points[i].y === points[i - 1].y;
                assert.ok(straight, `diagonal step ${JSON.stringify(points[i - 1])} -> ${JSON.stringify(points[i])}`);
            }
        }
    });
});

describe('clearCursor', () => {
    const [seam] = findSeams([monitor(0, 0, 162, 1920, 1080), UW_RIGHT]);

    it('lands a crossing to the left one cursor width inside the destination', () => {
        const target = mapAcrossSeam(seam, 1200, Side.AFTER);

        assert.deepEqual(clearCursor(seam, Side.AFTER, target, 24), {x: 1896, y: 1062, monitorIndex: 0});
    });

    it('leaves crossings to the right alone, the image is already on the destination', () => {
        const target = mapAcrossSeam(seam, 600, Side.BEFORE);

        assert.deepEqual(clearCursor(seam, Side.BEFORE, target, 24), target);
    });

    it('moves a crossing upwards above the seam for a horizontal seam', () => {
        const [horizontal] = findSeams([monitor(0, 0, 0, 2560, 1440), monitor(1, 320, 1440, 1920, 1080)]);
        const target = mapAcrossSeam(horizontal, 1280, Side.AFTER);

        assert.deepEqual(clearCursor(horizontal, Side.AFTER, target, 32), {x: 1280, y: 1408, monitorIndex: 0});
    });

    it('never leaves the destination monitor', () => {
        const [narrow] = findSeams([monitor(0, 0, 0, 16, 1080), monitor(1, 16, 0, 1920, 1080)]);
        const target = mapAcrossSeam(narrow, 500, Side.AFTER);

        assert.equal(clearCursor(narrow, Side.AFTER, target, 24).x, 0);
    });

    it('keeps the crossing path straight', () => {
        const target = clearCursor(seam, Side.AFTER, mapAcrossSeam(seam, 720, Side.AFTER), 24);

        assert.deepEqual(crossingPath(seam, 720, Side.AFTER, target), [{x: 1896, y: 720}, {x: 1896, y: 702}]);
    });
});

describe('seamAt', () => {
    const seams = findSeams([monitor(0, 0, 162, 1920, 1080), UW_RIGHT]);

    it('finds the seam under the top-left corner of the ultrawide', () => {
        assert.equal(seamAt(seams, 1920, 0), seams[0]);
    });

    it('ignores points away from any seam', () => {
        assert.equal(seamAt(seams, 0, 162), null);
        assert.equal(seamAt(seams, 1920, 1440), null);
        assert.equal(seamAt(seams, 1921, 0), null);
    });
});

describe('describeSeam', () => {
    it('summarises a seam for the logs', () => {
        const [seam] = findSeams([FHD_LEFT, UW_RIGHT]);

        assert.equal(describeSeam(seam), 'vertical seam at x=1920: [#0] 0-1080 <-> [#1] 0-1440');
    });
});
