#!/usr/bin/env node
// SPDX-License-Identifier: MIT
//
// Sets the release version in package.json and in the extension metadata.
// Usage: node scripts/set-version.mjs MAJOR.MINOR.PATCH

import {readFileSync, writeFileSync} from 'node:fs';

const version = process.argv[2] ?? '';
if (!/^\d+\.\d+\.\d+$/.test(version)) {
    console.error(`usage: set-version.mjs MAJOR.MINOR.PATCH (got "${version}")`);
    process.exit(1);
}

const files = [
    ['../package.json', 'version'],
    ['../src/metadata.json', 'version-name'],
];

for (const [path, key] of files) {
    const url = new URL(path, import.meta.url);
    const json = JSON.parse(readFileSync(url, 'utf8'));
    json[key] = version;
    writeFileSync(url, `${JSON.stringify(json, null, 2)}\n`);
    console.log(`${path.replace('../', '')}: ${key} = ${version}`);
}
