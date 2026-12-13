// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {bumpType, nextVersion} from '../../scripts/versioning.mjs';

describe('bumpType', () => {
    it('is a patch for fixes and commits without a type', () => {
        assert.equal(bumpType(['fix: keep the cursor on the Dell', 'Update README']), 'patch');
    });

    it('is a minor bump when there is a feature', () => {
        assert.equal(bumpType(['fix: typo', 'feat(prefs): add a setting']), 'minor');
    });

    it('is a major bump for a breaking change in the subject or the footer', () => {
        assert.equal(bumpType(['feat!: rename the settings']), 'major');
        assert.equal(bumpType(['refactor(seams)!: new API']), 'major');
        assert.equal(bumpType(['feat: new mapping\n\nBREAKING CHANGE: the old mode is gone']), 'major');
    });

    it('ignores previous release commits', () => {
        assert.equal(bumpType(['chore(release): v0.2.0', 'fix: something']), 'patch');
    });
});

describe('nextVersion', () => {
    it('bumps the patch version', () => {
        assert.equal(nextVersion('0.1.0', ['fix: something']), '0.1.1');
    });

    it('bumps the minor version and resets the patch', () => {
        assert.equal(nextVersion('0.1.3', ['feat: something']), '0.2.0');
    });

    it('keeps 0.x for breaking changes until 1.0.0', () => {
        assert.equal(nextVersion('0.4.2', ['feat!: something']), '0.5.0');
        assert.equal(nextVersion('1.4.2', ['feat!: something']), '2.0.0');
    });

    it('rejects a malformed current version', () => {
        assert.throws(() => nextVersion('v0.1', []), /MAJOR\.MINOR\.PATCH/);
    });
});
