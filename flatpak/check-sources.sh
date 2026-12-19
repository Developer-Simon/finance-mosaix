#!/bin/sh
# Checks that flatpak/generated-sources.json matches package-lock.json. Exit 1 when it is stale.
set -eu

cd "$(dirname "$0")/.."

if ! command -v flatpak-node-generator >/dev/null 2>&1; then
  echo "flatpak-node-generator nicht im PATH: installieren wie in flatpak/README.md beschrieben" >&2
  exit 1
fi

tmp_dir=$(mktemp -d)
trap 'rm -rf "$tmp_dir"' EXIT

flatpak-node-generator npm package-lock.json --electron-node-headers -o "$tmp_dir/generated-sources.json" >/dev/null

if ! cmp -s "$tmp_dir/generated-sources.json" flatpak/generated-sources.json; then
  echo "generated-sources.json ist veraltet: flatpak-node-generator neu ausführen (siehe flatpak/README.md)" >&2
  exit 1
fi
echo "generated-sources.json ist aktuell"
