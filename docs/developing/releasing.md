---
title: "Packaging and releases"
---

# Packaging and releases

Releases are cut by Release Please from `master`. The Windows installer is built on CI, and the Linux app is shipped as a Flatpak through a Flatpak repo that is published on GitHub Pages together with the documentation. This page describes the pipeline. The one-time key setup for the Flatpak repo is in `flatpak/README.md`.

## Packaging configuration

`apps/desktop/electron-builder.yml` configures the packages:

- `linux` builds a `dir` target.
- `win` builds an NSIS installer with a selectable installation directory.
- `npmRebuild: false`: the SQLite module ships Node-API prebuilds, so nothing is compiled during packaging.
- Artifact names follow `${productName}-${version}-${arch}.${ext}`.

The packaging command is `npm run dist -w @mosaix/desktop`, which runs `electron-vite build` and then `electron-builder`. Its output goes to `apps/desktop/dist/`.

## Release Please

`.github/workflows/release-please.yml` runs on every push to `master`. It uses `release-please-config.json` and `.release-please-manifest.json`:

- The `release` job runs `googleapis/release-please-action`. Its output `release_created` decides whether the Windows and publish jobs run.
- The version is written to `apps/desktop/package.json` and to the `<release version>` line of the Flatpak metainfo, which is marked `x-release-please-version`.
- Release Please does not update the `date` attribute of the metainfo. Set that date by hand when merging the release pull request.

## Windows job

The `windows` job runs only when a release was created. On `windows-latest` it:

1. Installs dependencies with `npm ci` and runs `npm run dist -w @mosaix/desktop -- --win nsis`.
2. Runs the unpacked app with `--smoke` from `apps/desktop/dist/win-unpacked/`.
3. Writes `SHA256SUMS-windows.txt` for the single `.exe` in `apps/desktop/dist/`. The job fails unless exactly one `.exe` is present.
4. Creates a build provenance attestation for the installer.
5. Uploads the installer and the checksum file to the release with `gh release upload`.

`CSC_IDENTITY_AUTO_DISCOVERY` is set to `false`, so the build does not look for a code-signing identity.

## Windows dry run

Start `release-please.yml` by hand with the `dry_run` input set to true. The `windows-dry` job then builds and smoke-tests the installer, uploads it as the workflow artifact `windows-installer`, and creates no release. Use it to check a packaging change without publishing anything.

## Publishing the site

Each release has a short text in `release-notes/<version>.md`, written before the release pull request is merged. The `release` job puts it on top of the GitHub release, and the [Releases](../using/releases.md) page shows the one of the current version. Without the file, both fall back to the list of changes.

The documentation builds its Windows download button, the Releases page and the [Release history](../using/release-history.md) from `CHANGELOG.md` (`docs/_plugins/releases.rb`). The button expects the installer name set by `artifactName` in `apps/desktop/electron-builder.yml`, so change both together.

The `publish` job calls `.github/workflows/pages.yml` after a release. The app input is `beta` when the tag contains a hyphen, and `stable` otherwise. `pages.yml` also runs on pushes to `master` that touch `docs/`, `pages/`, `scripts/docs/`, the shared `tokens.css`, `flatpak/`, or the workflow itself, and on manual runs. Its concurrency group `pages` queues deployments and does not cancel a running one.

The job `site` builds one GitHub Pages site with three parts:

- the documentation, built with Jekyll;
- the Flatpak repo under `/repo/`, mirrored from the published Pages site and updated when `app` is `stable` or `beta`;
- the [Linux install instructions](../using/installation.md#linux), which is part of the documentation.

`pages/build-site.sh` builds this site into `site/`. Without `--app`, it builds no app and only mirrors the published Flatpak repo. With `--app stable` or `--app beta`, it also builds the app into the repo through `flatpak/publish-repo.sh`, and writes the `.flatpakref` files and the `.flatpakrepo` file for each branch that exists. The documentation shows the download links only for branches that exist.

The signing key is read from the repository secret `FLATPAK_REPO_GPG_KEY` and imported into a temporary GnuPG home. The key setup is described in `flatpak/README.md`.

## Flatpak

- The manifest is `flatpak/io.github.developer_simon.finance_mosaix.yml`. Its app ID uses `_` where the electron-builder `appId` uses `-`, because Flatpak only allows `-` in the last part of an ID. See `flatpak/README.md`.
- The Flatpak build runs `npm ci --offline`. Packages and the Electron archive come from `flatpak/generated-sources.json`.
- Local builds and lint runs are described in `flatpak/README.md`.

## Regenerating generated-sources.json

After any change to `package-lock.json`, regenerate `flatpak/generated-sources.json` from the repository root with the pinned `flatpak-node-generator`. The exact command is in `flatpak/README.md`. The CI job `flatpak-sources` runs `flatpak/check-sources.sh`, which regenerates the file into a temporary directory and fails when the checked-in copy differs.
