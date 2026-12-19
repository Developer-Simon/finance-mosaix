#!/usr/bin/env bash
# Installs the browser tooling for the screenshot script into <repo>/.cache/docs-tools.
#
# Usage: scripts/docs/tools.sh
#
# Installs Playwright at a pinned version without touching package.json, then
# the Chromium build it drives. Safe to run again: both steps are no-ops when
# the pinned version and the browser are already present.
set -euo pipefail

playwright_version="1.66.1"
root="$(cd "$(dirname "$0")/../.." && pwd)"
prefix="$root/.cache/docs-tools"

mkdir -p "$prefix"
npm install --prefix "$prefix" --no-save --no-audit --no-fund "playwright@$playwright_version"
npx --prefix "$prefix" playwright install chromium
echo "docs tools ready in $prefix"
