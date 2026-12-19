#!/usr/bin/env bash
# Mirrors the Flatpak repo published on GitHub Pages into <repo-dir>. For stable or beta it then builds the
# app into that repo, signed, and updates the repo metadata. pages/build-site.sh calls this.
#
#   publish-repo.sh stable|beta|none <repo-dir>
#
# none only mirrors: it needs the public key (repo-signing-key.asc), not the private one.
# stable and beta need the private key in the GnuPG home, matching repo-signing-key.asc.
# Needs flatpak, flatpak-builder, ostree, gpg and curl; locally they all come with org.flatpak.Builder,
# see README.md.
set -euo pipefail

branch=$1
repo=$(realpath -m "$2")
here=$(dirname "$(realpath "$0")")
app_id=io.github.developer_simon.finance_mosaix
pages_url=${PAGES_URL:-https://developer-simon.github.io/finance-mosaix}
keep=${KEEP_VERSIONS:-3} # versions per branch; GitHub Pages sites may be 1 GB at most
key_file=$here/repo-signing-key.asc

case $branch in
  stable|beta|none) ;;
  *) echo "branch must be stable, beta or none, not '$branch'" >&2; exit 1 ;;
esac

# Checked before anything is touched. A 404 means nothing is published yet; any other failure stops here,
# because starting over would cut existing installations off from updates.
status=$(curl -sS -o /dev/null -w '%{http_code}' "$pages_url/repo/config") || true
case $status in
  200|404) ;;
  *) echo "$pages_url/repo/config answered HTTP $status" >&2; exit 1 ;;
esac

if [ "$branch" = none ] && [ "$status" = 404 ]; then
  echo "Nothing published at $pages_url yet, nothing to mirror"
  exit 0
fi

if [ "$branch" != none ]; then
  keys=$(gpg --show-keys --with-colons "$key_file")
  fingerprint=$(awk -F: '$1 == "fpr" { print $10; exit }' <<<"$keys")
  if ! gpg --list-secret-keys "$fingerprint" >/dev/null 2>&1; then
    echo "secret key $fingerprint (repo-signing-key.asc) is not in the GnuPG home" >&2
    exit 1
  fi
fi

rm -rf "$repo"
mkdir -p "$repo"
ostree init --repo="$repo" --mode=archive-z2

if [ "$status" = 200 ]; then
  ostree remote add --repo="$repo" --gpg-import="$key_file" published "$pages_url/repo"
  ostree pull --repo="$repo" --mirror --depth=$((keep - 1)) published
  ostree remote delete --repo="$repo" published
else
  echo "Nothing published at $pages_url yet, starting a new repo"
fi

if [ "$branch" = none ]; then
  ostree refs --repo="$repo"
  exit 0
fi

flatpak-builder --user --force-clean --disable-rofiles-fuse --default-branch="$branch" \
  --state-dir="$here/.flatpak-builder" --repo="$repo" --gpg-sign="$fingerprint" \
  "$here/build-dir" "$here/$app_id.yml"

# Nobody installs the debug symbols from here, they would only fill up the site.
for ref in $(ostree refs --repo="$repo" | grep -F "runtime/$app_id.Debug/" || true); do
  ostree refs --repo="$repo" --delete "$ref"
done

flatpak build-update-repo --gpg-sign="$fingerprint" --title="Finance mosaix" --default-branch=stable \
  --generate-static-deltas --prune --prune-depth=$((keep - 1)) "$repo"

ostree refs --repo="$repo"
du -sh "$repo"
