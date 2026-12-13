// SPDX-License-Identifier: MIT
//
// Next release version from Conventional Commits messages. Pure functions,
// unit tested in tests/unit/versioning.test.js.

const RELEASE_COMMIT = /^chore\(release\):/;
const BREAKING_SUBJECT = /^\w+(\([^)]*\))?!:/;
const BREAKING_FOOTER = /^BREAKING[ -]CHANGE:/m;
const FEATURE = /^feat(\([^)]*\))?:/;

/**
 * Kind of version bump implied by a set of commit messages.
 *
 * @param {string[]} messages  Full commit messages (subject and body).
 * @returns {'major'|'minor'|'patch'}
 */
export function bumpType(messages) {
    let type = 'patch';

    for (const message of messages) {
        const subject = message.trim().split('\n')[0];
        if (RELEASE_COMMIT.test(subject))
            continue;
        if (BREAKING_SUBJECT.test(subject) || BREAKING_FOOTER.test(message))
            return 'major';
        if (FEATURE.test(subject))
            type = 'minor';
    }

    return type;
}

/**
 * Next version after `current` for the given commit messages. While the
 * major version is 0, breaking changes bump the minor version.
 *
 * @param {string} current  MAJOR.MINOR.PATCH
 * @param {string[]} messages
 * @returns {string}
 */
export function nextVersion(current, messages) {
    if (!/^\d+\.\d+\.\d+$/.test(current))
        throw new Error(`"${current}" is not MAJOR.MINOR.PATCH`);

    const [major, minor, patch] = current.split('.').map(Number);

    switch (bumpType(messages)) {
    case 'major':
        return major === 0 ? `0.${minor + 1}.0` : `${major + 1}.0.0`;
    case 'minor':
        return `${major}.${minor + 1}.0`;
    default:
        return `${major}.${minor}.${patch + 1}`;
    }
}
