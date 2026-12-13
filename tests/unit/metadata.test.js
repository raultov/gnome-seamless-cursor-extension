// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {describe, it} from 'node:test';

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const metadata = JSON.parse(read('src/metadata.json'));
const packageJson = JSON.parse(read('package.json'));
const schema = read(`src/schemas/${metadata['settings-schema']}.gschema.xml`);

describe('metadata.json', () => {
    it('has a UUID in the name@namespace form outside gnome.org', () => {
        assert.match(metadata.uuid, /^[a-z0-9-]+@[a-z0-9.-]+$/);
        assert.ok(!metadata.uuid.endsWith('gnome.org'));
    });

    it('uses a MAJOR.MINOR.PATCH version that matches package.json', () => {
        assert.match(metadata['version-name'], /^\d+\.\d+\.\d+$/);
        assert.equal(metadata['version-name'], packageJson.version);
    });

    it('points at the settings schema shipped with the extension', () => {
        assert.ok(schema.includes(`id="${metadata['settings-schema']}"`));
    });

    it('declares the supported GNOME Shell versions', () => {
        assert.ok(Array.isArray(metadata['shell-version']) && metadata['shell-version'].length > 0);
    });
});
