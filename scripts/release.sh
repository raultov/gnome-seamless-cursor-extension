#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
#
# Cuts a release from the checked out commit of main: sets the version,
# commits and tags it, builds the extension zip and publishes a GitHub release.
# Run by the release job of .github/workflows/ci.yml, which needs GH_TOKEN and
# permission to push to main.
#
# Usage: scripts/release.sh [VERSION]
#   Without VERSION the next version is computed from the commit messages since
#   the last tag (scripts/next-version.mjs), and nothing is released when src/
#   has not changed since that tag.

set -euo pipefail

cd "$(dirname "$0")/.."

requested=${1:-}

git fetch --quiet --tags origin main
if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
    echo "main has moved on since this commit; the run for the newer commit releases it."
    exit 0
fi

last_tag=$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null || true)

if [ -n "$requested" ]; then
    version=$requested
elif [ -z "$last_tag" ]; then
    version=$(node -p "JSON.parse(require('fs').readFileSync('package.json', 'utf8')).version")
elif git diff --quiet "$last_tag" HEAD -- src/; then
    echo "src/ has not changed since $last_tag; nothing to release."
    exit 0
else
    version=$(git log --format='%B%x00' "$last_tag..HEAD" | node scripts/next-version.mjs "${last_tag#v}")
fi

if ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "'$version' is not MAJOR.MINOR.PATCH" >&2
    exit 1
fi
if git rev-parse -q --verify "refs/tags/v$version" >/dev/null; then
    echo "tag v$version already exists" >&2
    exit 1
fi

echo "Releasing v$version (previous: ${last_tag:-none})"
node scripts/set-version.mjs "$version"
if ! git diff --quiet; then
    git commit -q -am "chore(release): v$version"
fi
git tag -a "v$version" -m "v$version"
git push --quiet origin HEAD:main "v$version"

make pack
gh release create "v$version" dist/*.shell-extension.zip \
    --title "v$version" --generate-notes --verify-tag
