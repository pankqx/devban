#!/usr/bin/env bash
# Builds devban@pankqx.github.io.shell-extension.zip for extensions.gnome.org
# or for "gnome-extensions install".
set -euo pipefail
cd "$(dirname "$0")/../extension"
mkdir -p ../build
gnome-extensions pack --force --out-dir ../build \
    --extra-source=lib --extra-source=renderer --extra-source=icons --extra-source=samples \
    --schema=schemas/org.gnome.shell.extensions.devban.gschema.xml .
ls -la ../build
