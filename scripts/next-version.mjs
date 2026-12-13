#!/usr/bin/env node
// SPDX-License-Identifier: MIT
//
// Prints the next release version.
// Usage: git log --format='%B%x00' vX.Y.Z..HEAD | node scripts/next-version.mjs X.Y.Z

import {readFileSync} from 'node:fs';

import {nextVersion} from './versioning.mjs';

const messages = readFileSync(0, 'utf8').split('\0').filter(message => message.trim());
console.log(nextVersion(process.argv[2] ?? '', messages));
