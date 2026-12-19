#!/bin/sh
# Checks that flatpak/generated-sources.json matches package-lock.json. Exit 1 when it is stale.
set -eu

cd "$(dirname "$0")/.."

if command -v flatpak-node-generator >/dev/null 2>&1; then
  generator="flatpak-node-generator"
else
  generator="flatpak run --filesystem=host --command=flatpak-node-generator org.flatpak.Builder"
fi

tmp_dir="$PWD/flatpak/.flatpak-builder"
mkdir -p "$tmp_dir"
trap 'rm -rf "$tmp_dir"' EXIT

$generator npm package-lock.json --electron-node-headers -o "$tmp_dir/generated-sources.json" >/dev/null

if ! cmp -s "$tmp_dir/generated-sources.json" flatpak/generated-sources.json; then
  echo "generated-sources.json ist veraltet: flatpak-node-generator neu ausführen (siehe flatpak/README.md)" >&2
  exit 1
fi
echo "generated-sources.json ist aktuell"
