---
title: "Development setup"
---

# Development setup

This page covers the commands for working on the code, the smoke test, and the local docs and screenshot tooling. The repository root is the directory that holds `package.json`, `.nvmrc`, and the `apps/`, `packages/`, `docs/` and `scripts/` folders.

## Requirements

- Node.js 24, as pinned in `.nvmrc`. The root `package.json` declares `engines.node >=22`, but CI uses the `.nvmrc` version.
- npm, which ships with Node.js. The repository uses npm workspaces (`packages/*` and `apps/*`).
- For the docs build: podman or docker. The build runs Jekyll in a Ruby container, so no Ruby is needed on the host.
- For the screenshots: a desktop session with a display.

## Install and test

    npm install
    npm test
    npm run typecheck

`npm test` runs Vitest across the workspaces. `npm run typecheck` runs `tsc` in every workspace that has a `typecheck` script. CI runs both on Ubuntu and Windows.

## Run the app

    npm run dev

`npm run dev` starts the desktop app in development mode with `electron-vite dev`. If the Electron binary is missing or outdated, the command downloads it first. Its data is stored in `.dev-data/` in the repository root. That folder is not versioned.

## Smoke test

The smoke test builds the desktop app and starts it with `--smoke`:

    npm run smoke -w @mosaix/desktop

The app starts the embedded server, checks `/api/health`, then creates an encrypted book and exports it. The process exits with code 1 when the health check or one of these steps fails.

On Linux without a display, run it under a virtual X server. CI does the same on Linux:

    xvfb-run -a npm run smoke -w @mosaix/desktop -- --no-sandbox

## Build the desktop app

    npm run build -w @mosaix/desktop

This runs `electron-vite build` and writes the output to `apps/desktop/out/`. Packaging is described in [Packaging and releases](releasing.md).

## Build on macOS

This path is untested. `apps/desktop/electron-builder.yml` has no `mac` target, and CI and the release do not build for macOS.

Meet the requirements under **Requirements**, then run:

    npm install
    npm run dist -w @mosaix/desktop

The output is written to `apps/desktop/dist/`.

## Build the documentation locally

    scripts/docs/build-local.sh

The script builds the site the way GitHub Pages does, into `site-docs/` in the repository root. It runs Jekyll, then Pagefind for the search index, then `scripts/docs/check_site.py`. The check reports broken internal links and anchors, navigation entries without a source file, published pages missing from the navigation, navigation deeper than three levels, and redirect pages that do not point to their target.

To preview the site in a browser:

    scripts/docs/build-local.sh --serve

The site is then served at <http://127.0.0.1:4000/finance-mosaix/> until you press Ctrl-C. The script stores the local URL in `.cache/docs-local.yml`, so redirects point at the local server.

## Regenerate the screenshots

The screenshots in `docs/images/` are taken from the built desktop app. Run these steps in order:

    scripts/docs/tools.sh
    npm run build -w @mosaix/desktop
    node scripts/docs/screenshots.mjs

`scripts/docs/tools.sh` installs Playwright at a pinned version and the Chromium build it drives, both into `.cache/docs-tools/`. It does not change `package.json`. `screenshots.mjs` needs a display, because it captures the app window from the main process. It writes the PNG files into `docs/images/`, each one twice: `name.png` in light and `name-dark.png` in dark. A page shows both with the classes `only-light` and `only-dark`, and the site displays the one that matches its theme.

## Ignored paths

These paths are not versioned, see `.gitignore`:

- `node_modules/` and `out/`
- `.dev-data/`
- `.cache/`, which holds the docs tooling and the local serve link
- `site-docs/`, the local docs build
- `secrets/`, which must never be committed
