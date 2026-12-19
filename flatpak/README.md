# Flatpak

Manifest for Flathub. App ID `io.github.developer_simon.finance_mosaix`: Flatpak only allows `-` in the last
part of the ID, hence `_` instead of `-` in the GitHub name. The electron-builder `appId` stays unchanged.

The app has no filesystem access. Excel import and export go through the system dialog (document portal),
so the Flatpak needs no `--filesystem` permission. Data lives in `$XDG_DATA_HOME/finance-mosaix` inside the
sandbox (`~/.var/app/io.github.developer_simon.finance_mosaix/data/finance-mosaix` on the host);
`MOSAIX_DATA_DIR` overrides it in `finance-mosaix.sh`.

Offline build: `npm ci --offline` runs in the repository root (npm workspaces). Its packages and the Electron zip come
from `generated-sources.json`, so the build needs no network access. `better-sqlite3-multiple-ciphers` is
compiled against the Electron headers, which is why the generator runs with `--electron-node-headers`.

## Building locally

Once:

    flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
    flatpak install --user flathub org.flatpak.Builder org.freedesktop.Sdk//26.08 \
      org.freedesktop.Sdk.Extension.node24//26.08 org.electronjs.Electron2.BaseApp//26.08

Build, install, run (in the repository root):

    flatpak run org.flatpak.Builder --user --force-clean --disable-rofiles-fuse --repo=flatpak/repo \
      flatpak/build-dir flatpak/io.github.developer_simon.finance_mosaix.yml
    flatpak install --user --reinstall ./flatpak/repo io.github.developer_simon.finance_mosaix
    flatpak run io.github.developer_simon.finance_mosaix

Lint like Flathub does:

    flatpak run --command=flatpak-builder-lint org.flatpak.Builder manifest flatpak/io.github.developer_simon.finance_mosaix.yml
    flatpak run --command=flatpak-builder-lint org.flatpak.Builder repo flatpak/repo

Locally, the linters also report `appstream-external-screenshot-url` and
`appstream-screenshots-not-mirrored-in-ostree`; on Flathub the build mirrors the screenshots itself.
(The metainfo has no `<screenshots>` block yet.)

## One-time setup

To be written: signing key and Pages repo for our own Flatpak repository, analogous to Mailophant.

## After changes to package-lock.json

Regenerate `generated-sources.json` from the repository root:

    flatpak run --command=flatpak-node-generator org.flatpak.Builder npm package-lock.json \
      --electron-node-headers -o flatpak/generated-sources.json

## Flathub

Later, the manifest's `sources` switch to `type: git` (repository, tag, commit) for the Flathub submission.
