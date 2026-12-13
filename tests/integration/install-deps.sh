#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
#
# Installs what the integration tests need on a bare Ubuntu 26.04 (GNOME 50)
# system, as root. Used by CI and by `make integration-docker`.

set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
    ca-certificates \
    dbus-daemon \
    git \
    gir1.2-adw-1 \
    gnome-shell \
    gnome-shell-common \
    libegl-mesa0 \
    libgl1-mesa-dri \
    libglib2.0-bin \
    make \
    mutter-common-bin \
    python3-dbusmock \
    zip
