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

The manifest lint reports the error `appid-url-not-reachable`: the app ID maps to
`github.com/developer-simon/finance_mosaix`, but the repository is `Developer-Simon/finance-mosaix`. It goes away
once the repository URL matches the app ID or the metainfo `<url>` is set to a reachable page.

## Release notes in the metainfo

Release Please bumps the `<release version>` line in the metainfo (marked `x-release-please-version`). It does not
update the `date` attribute, so set the date of the new release by hand when merging the release PR.

## One-time setup

The Flatpak repo is published on GitHub Pages together with the docs (`pages/build-site.sh`, `flatpak/publish-repo.sh`). Once, by hand:

1. Create the key, export the public part to `flatpak/repo-signing-key.asc` and keep the private part offline:

       gpg --quick-gen-key "Finance mosaix Flatpak repo" ed25519 sign never
       gpg --armor --export <FPR> > flatpak/repo-signing-key.asc

2. Store the private key as a secret for the workflows:

       gpg --armor --export-secret-keys <FPR> | gh secret set FLATPAK_REPO_GPG_KEY

3. Check that Pages is set to "GitHub Actions":

       gh api repos/{owner}/{repo}/pages --jq .build_type

   The result must be `workflow`.

The deploy always runs from `master`, so no tag rule is needed.

## After changes to package-lock.json

Regenerate `generated-sources.json` from the repository root:

    pip install "git+https://github.com/flatpak/flatpak-builder-tools@9d86d336a39b9af38b86f114b6ce5820fe260f91#subdirectory=node"
    flatpak-node-generator npm package-lock.json --electron-node-headers -o flatpak/generated-sources.json

The generator bundled in `org.flatpak.Builder` is too old for Electron 45 (`KeyError` on `electron-v45.8.2-linux-armv7l.zip`),
so use the pinned version from the pip command above.

`flatpak/check-sources.sh` regenerates the file into a temporary directory and fails when the checked-in copy
differs. CI runs it in the job `flatpak-sources`. CI installs the generator from a pinned flatpak-builder-tools
commit, so the local run uses the same generator version (`flatpak-node-generator` on `PATH`).

## Flathub

Later, the manifest's `sources` switch to `type: git` (repository, tag, commit) for the Flathub submission.
