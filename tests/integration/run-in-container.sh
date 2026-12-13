#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
#
# Runs the integration tests inside a bare container, as root (CI and
# `make integration-docker`). GNOME Shell needs a system D-Bus and logind, which
# a container does not have, so this starts a system bus and a logind mock
# (python-dbusmock) before running tests/integration/run.sh.

set -euo pipefail

cd "$(dirname "$0")/../.."

dbus-uuidgen --ensure
if [ ! -S /run/dbus/system_bus_socket ]; then
    mkdir -p /run/dbus
    dbus-daemon --system --fork --nopidfile
fi

python3 -m dbusmock --system --template logind > /tmp/logind-mock.log 2>&1 &
mock=$!
trap 'kill "$mock" 2>/dev/null || true' EXIT

for _ in $(seq 50); do
    if gdbus introspect --system --dest org.freedesktop.login1 \
        --object-path /org/freedesktop/login1 >/dev/null 2>&1; then
        break
    fi
    sleep 0.1
done

tests/integration/run.sh
