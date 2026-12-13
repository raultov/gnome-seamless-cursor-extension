# Seamless Cursor

[![CI](https://github.com/raultov/gnome-seamless-cursor-extension/actions/workflows/ci.yml/badge.svg)](https://github.com/raultov/gnome-seamless-cursor-extension/actions/workflows/ci.yml)

A GNOME Shell extension that moves the pointer between monitors of different
sizes **proportionally**, so it never gets stuck where a taller monitor meets a
shorter one.

```
 GNOME default                          With Seamless Cursor

 +---------+-------------+              +---------+-------------+
 | 1080p   |             |              | 1080p   |             |
 |       --+->           |              |       --+->  (same    |
 |         |  1440p      |              |         |   relative  |
 +---------+             |              +---------+    height)  |
   stuck <-+--           |              lands at <+--           |
           +-------------+              75% height+-------------+
```

With a 1920x1080 monitor next to a 3440x1440 one, GNOME lets the pointer cross
only where both edges overlap, at the same pixel row. Pushing the pointer
against the part of the tall monitor that has no neighbour does nothing.

Seamless Cursor maps the position across the shared edge instead: top to top,
middle to middle, bottom to bottom. Each monitor keeps its own resolution and
scale.

## Features

- Works with any number of monitors, side by side or stacked, in any order.
- Several monitors on the same side of an edge are treated as one span (for
  example two 1080p monitors stacked next to a 1440p ultrawide).
- Two mapping modes:
  - **Proportional** (default): the position keeps its relative height
    (or width, for stacked monitors).
  - **Nearest point**: the position is kept where both edges overlap, and the
    pointer only moves to the nearest point elsewhere.
- Optional edge resistance: push a number of pixels against the edge before
  crossing.
- Window drags cross the edge the way GNOME normally does, unless you enable
  remapping while dragging.
- Removes GNOME hot corners that end up on a shared edge. GNOME adds a hot
  corner to every top corner without a monitor beside it; once the extension
  connects that corner to a neighbour, the hot corner would block the crossing
  and open the overview. Other hot corners are left alone, and GNOME's are
  restored when the extension is disabled.
- Re-reads the monitor layout whenever it changes.

## Requirements

- GNOME Shell 50 (Wayland). It has been tested on GNOME Shell 50.1.

## Installation

### From a release

Download `seamless-cursor@raultov.github.io.shell-extension.zip` from the
[latest release](https://github.com/raultov/gnome-seamless-cursor-extension/releases/latest),
then:

```sh
gnome-extensions install --force seamless-cursor@raultov.github.io.shell-extension.zip
```

On Wayland GNOME Shell only picks up new extensions at login, so log out and
back in, then:

```sh
gnome-extensions enable seamless-cursor@raultov.github.io
```

### From source

```sh
git clone https://github.com/raultov/gnome-seamless-cursor-extension.git
cd gnome-seamless-cursor-extension
make install
```

`make install` compiles the settings schema and symlinks `src/` into
`~/.local/share/gnome-shell/extensions/`. Log out and back in and enable the
extension as above. To remove the development install, run
`gnome-extensions disable seamless-cursor@raultov.github.io` and `make uninstall`.

## Settings

Open them with `gnome-extensions prefs seamless-cursor@raultov.github.io` or from
the Extensions app.

| Setting | Key | Default |
|---|---|---|
| Mapping | `mapping-mode` (`proportional` or `clamp`) | `proportional` |
| Edge resistance, in pixels (0 crosses immediately) | `pressure-threshold` | `0` |
| Remap while dragging windows | `warp-while-dragging` | `false` |
| Remove hot corners on shared edges | `suppress-hot-corners` | `true` |
| Debug logging to the journal | `debug` | `false` |

With debug logging on, follow the log with
`journalctl --user -f -o cat /usr/bin/gnome-shell | grep seamless-cursor`.

## How it works

1. `src/seams.js` finds every *seam*: a line shared by monitors on both of its
   sides. It also computes where the pointer should land after crossing. It is
   plain JavaScript with no GNOME imports, so it is unit tested with Node.
2. `src/extension.js` puts two pointer barriers (`Meta.Barrier`) on each seam,
   one per crossing direction. When the pointer hits one, the extension removes
   that barrier, moves the pointer to the mapped position and puts the barrier
   back 50 ms later. The barrier for the opposite direction stays in place, so
   the pointer cannot slip back.
3. The pointer is moved in straight steps: across the seam where it met it,
   then along the destination edge. When the destination has no pixels at that
   height, it first slides along the seam and crosses at the target height.
4. The cursor image is drawn to the right of and below the pointer position.
   After crossing to the left or upwards, the pointer lands one cursor size
   (`cursor-size` in `org.gnome.desktop.interface`) inside the destination, so
   the whole arrow appears there. Otherwise the change of height would look
   like a jump on the monitor the pointer is leaving.

Some Mutter behaviours this design works around:

- A blocked pointer is held exactly on the barrier line, and a pointer on the
  line is blocked again by its next motion. Targets are therefore away from the
  line.
- Pointer warps are subject to barriers like any other motion.
- Every push against a barrier is reported as a new hit, and `release()` is
  only honoured for the latest one. Releasing from the main thread races with
  new input, so the extension removes the barrier instead.
- A diagonal motion counts as blocked unless the barrier also allows its
  component along the barrier, so each barrier allows both parallel directions.
- The same applies to every other barrier, including GNOME's hot corners and
  the top bar, so a single diagonal warp can be stopped half way. That is why
  the pointer is moved in straight steps.

## Known limitations

- Mutter applies barriers to every pointer motion, including programmatic warps
  and absolute pointer input such as remote desktop sessions. Those motions
  are stopped and remapped at a seam like mouse motion. GNOME's own barriers
  (hot corners, the top bar) behave the same way.
- With "Remap while dragging windows" off, a dragged window can still get stuck
  where the edges do not overlap, as in GNOME without the extension.
- GNOME keeps the pointer inside the top bar at the right edge of the primary
  monitor, so the system menu is easy to hit. Crossings out of that strip are
  still blocked, as without the extension.
- Another extension that warps the pointer
  ([WaylandMouseLock](https://github.com/a904guy/WaylandMouseLock)) reports that
  on Mutter 50.1 and older, synthetic pointer events can crash the session if a
  window is destroyed under the pointer, and that this is fixed upstream. It has
  not been reproduced with this extension.

## Development

```sh
make test                # unit tests (Node.js 20 or newer)
make check               # unit tests, syntax check and schema validation
make integration         # end-to-end tests in a headless GNOME Shell 50
make integration-docker  # the same, in a throwaway Ubuntu 26.04 container, as CI does
make pack                # build dist/<uuid>.shell-extension.zip
```

`make integration` starts a throwaway headless GNOME Shell with two virtual
monitors (1920x1080 and 3440x1440) in three layouts: the ultrawide on the left,
the 1080p monitor on the left, and the 1080p monitor as primary 162 px lower
(which gives the ultrawide a GNOME hot corner on the seam). Hot corners are
enabled. A test harness extension (`tests/integration/harness/`) moves a
virtual pointer across the seam and checks where it lands. It also checks the
mapping modes, edge resistance, diagonal and fast motion, the hot corner
handling (including that the overview stays closed), and that the preferences
window opens.

Each run uses its own D-Bus session and XDG directories, so it does not touch
the desktop session, and every process it starts is stopped at the end. It
needs GNOME Shell 50, `dbus-run-session` and `gdctl`. Set
`MSTEST_KEEP_LOGS=<dir>` to keep the shell logs. In a container, which has no
system D-Bus or logind, `tests/integration/run-in-container.sh` starts a system
bus and a logind mock (python-dbusmock) first.

### Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and on pull requests:

- **Unit tests and checks** on the GitHub runner: `make check` and `make pack`.
  The built zip is kept as a workflow artifact.
- **Integration tests** in an `ubuntu:26.04` container, because the runner
  images ship an older GNOME. If they fail, the GNOME Shell logs are uploaded as
  an artifact.

### Releasing

Releases are automatic. After every push to `main` whose tests pass, the
**Release** job of the CI workflow cuts a new version **if anything under
`src/` changed** since the last tag. Changes that only touch documentation,
tests or the workflows are not released.

The version follows [Conventional Commits](https://www.conventionalcommits.org)
in the messages since the last tag:

| Commits since the last release | Next version |
|---|---|
| any `feat:` | minor (`0.1.3` → `0.2.0`) |
| a breaking change (`feat!:`, `fix!:` or a `BREAKING CHANGE:` footer) | major (`1.4.2` → `2.0.0`); minor while the version is `0.x` |
| anything else (`fix:`, `perf:`, messages without a type) | patch (`0.1.0` → `0.1.1`) |

The job (`scripts/release.sh`):

1. sets the version in `package.json` and `src/metadata.json` (`version-name`)
   and commits it to `main` as `chore(release): vX.Y.Z`;
2. creates the tag `vX.Y.Z`;
3. builds the extension zip and publishes a GitHub release with it and
   generated release notes.

To release on demand or with an exact version (for example `1.0.0`), open the
**CI** workflow in the **Actions** tab, choose **Run workflow** on `main` and
fill in the version, or leave it empty for the automatic one.

If two pushes land close together, only the run for the newest commit
releases. If `main` is protected, allow GitHub Actions to push to it, or the
release fails. The version can also be set locally with
`make version VERSION=X.Y.Z`.

### Publishing on extensions.gnome.org

GNOME extensions are distributed through
[extensions.gnome.org](https://extensions.gnome.org), not through npm; the
`package.json` here is only development tooling and is not published. To
publish a release, download its zip and upload it at
<https://extensions.gnome.org/upload/>. Each upload goes through a human review
before it becomes available.

### Layout

```
src/
  extension.js   barriers and pointer warps (GNOME Shell side)
  seams.js       seam detection and position mapping (pure, unit tested)
  prefs.js       preferences window
  metadata.json
  schemas/       GSettings schema
tests/
  unit/          Node.js unit tests
  integration/   headless GNOME Shell end-to-end tests
scripts/
  release.sh       cut a release (run by CI)
  versioning.mjs   next version from Conventional Commits (unit tested)
  next-version.mjs
  set-version.mjs
.github/workflows/
  ci.yml           tests on every push and pull request, release on main
```

## License

MIT. See [LICENSE](LICENSE).
