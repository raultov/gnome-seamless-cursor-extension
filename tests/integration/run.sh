#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
#
# Runs the extension inside a throwaway headless GNOME Shell with two virtual
# monitors (1920x1080 and 3440x1440) and moves a virtual pointer across the
# edge between them, once with each monitor on the left. Each run uses its own
# D-Bus session, home and XDG directories, so it does not touch the running
# desktop session.

set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
UUID=$(sed -n 's/.*"uuid": *"\([^"]*\)".*/\1/p' "$ROOT/src/metadata.json")
NAME=$(sed -n 's/.*"name": *"\([^"]*\)".*/\1/p' "$ROOT/src/metadata.json")
HARNESS_UUID=harness@seamless-cursor-tests
SHELL_TIMEOUT=90
WORK=$(mktemp -d)

# Stops every process that belongs to a test session (identified by its
# XDG_RUNTIME_DIR), unmounts the FUSE mounts they leave behind and removes the
# work directory.
cleanup() {
    local pids
    pids=$(grep -lsz "XDG_RUNTIME_DIR=$WORK/" /proc/[0-9]*/environ | cut -d/ -f3 || true)
    if [ -n "$pids" ]; then
        echo "$pids" | xargs -r kill -TERM 2>/dev/null || true
        sleep 1
    fi
    pids=$(grep -lsz "XDG_RUNTIME_DIR=$WORK/" /proc/[0-9]*/environ | cut -d/ -f3 || true)
    if [ -n "$pids" ]; then
        echo "$pids" | xargs -r kill -KILL 2>/dev/null || true
    fi
    { grep -F "$WORK/" /proc/mounts || true; } | awk '{print $2}' | while read -r mount; do
        fusermount3 -u "$mount" 2>/dev/null || fusermount -u "$mount" 2>/dev/null || true
    done
    rm -rf "$WORK" || true
}
trap cleanup EXIT

glib-compile-schemas --strict "$ROOT/src/schemas"
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS XDG_SESSION_TYPE
export GVFS_DISABLE_FUSE=1 GIO_USE_VFS=local

# Runs one headless shell. "default" keeps Mutter's layout; the others
# rearrange the virtual monitors with gdctl: "short-left" puts the 1920x1080
# one on the left, top aligned; "short-left-offset" makes it primary and moves
# it 162 px down.
run_shell() {
    local layout=$1
    local dir="$WORK/$layout"
    local log="$dir/shell.log"

    mkdir -p "$dir"/{home,config,cache,state,data/gnome-shell/extensions}
    mkdir -m 700 "$dir/runtime"
    ln -s "$ROOT/src" "$dir/data/gnome-shell/extensions/$UUID"
    ln -s "$ROOT/tests/integration/harness" "$dir/data/gnome-shell/extensions/$HARNESS_UUID"

    HOME="$dir/home" \
    XDG_CONFIG_HOME="$dir/config" \
    XDG_CACHE_HOME="$dir/cache" \
    XDG_STATE_HOME="$dir/state" \
    XDG_DATA_HOME="$dir/data" \
    XDG_RUNTIME_DIR="$dir/runtime" \
    MSTEST_LAYOUT="$layout" \
    MSTEST_UUID="$UUID" \
    MSTEST_NAME="$NAME" \
    timeout --kill-after=5 $((SHELL_TIMEOUT + 15)) dbus-run-session -- bash -c '
        gsettings set org.gnome.shell disable-user-extensions false
        gsettings set org.gnome.shell enabled-extensions "['"'$UUID', '$HARNESS_UUID'"']"
        gsettings set org.gnome.shell welcome-dialog-last-shown-version "999"
        # Ubuntu turns hot corners off by default; the tests need them.
        gsettings set org.gnome.desktop.interface enable-hot-corners true
        timeout --kill-after=5 '"$SHELL_TIMEOUT"' gnome-shell --headless --no-x11 \
            --wayland-display=seamless-cursor-test-$$ \
            --virtual-monitor 1920x1080 --virtual-monitor 3440x1440 &
        shell=$!
        if [ "$MSTEST_LAYOUT" != default ]; then
            for _ in $(seq 50); do gdctl show >/dev/null 2>&1 && break; sleep 0.2; done
            connector() { gdctl show | awk -v mode="$1@" "/Monitor /{c=\$2} index(\$0, mode){print c; exit}"; }
            short=$(connector 1920x1080)
            tall=$(connector 3440x1440)
            case "$MSTEST_LAYOUT" in
                short-left)
                    gdctl set -L -M "$short" --x 0 --y 0 -L --primary -M "$tall" --x 1920 --y 0 ;;
                short-left-offset)
                    # Lower 1080p primary on the left: GNOME puts a hot corner
                    # on the top-left corner of the ultrawide, on the seam.
                    gdctl set -L --primary -M "$short" --x 0 --y 162 -L -M "$tall" --x 1920 --y 0 ;;
            esac || echo "MSTEST INFO gdctl could not apply the layout"
        fi
        wait $shell
    ' > "$log" 2>&1 || true

    echo "== layout: $layout"
    grep -E 'MSTEST|JS ERROR' "$log" || true
    if [ -n "${MSTEST_KEEP_LOGS:-}" ]; then
        mkdir -p "$MSTEST_KEEP_LOGS"
        cp "$log" "$MSTEST_KEEP_LOGS/shell-$layout.log"
    fi

    if ! grep -q 'MSTEST DONE' "$log"; then
        echo "Integration test did not finish. Last lines of the shell log:" >&2
        tail -n 40 "$log" >&2
        return 1
    fi

    grep -q 'MSTEST DONE passed=[0-9]* failed=0' "$log"
}

status=0
run_shell default || status=1
run_shell short-left || status=1
run_shell short-left-offset || status=1
exit "$status"
