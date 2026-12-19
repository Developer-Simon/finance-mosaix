#!/usr/bin/env bash
# Builds the whole GitHub Pages site into site/: the docs and the Flatpak repo.
#
#   pages/build-site.sh [--app stable|beta]
#
# Without --app the Flatpak repo is only mirrored from Pages. While nothing is published there, the site
# holds the docs alone. Runs from any directory.
set -euo pipefail

app=none
while [ $# -gt 0 ]; do
  case $1 in
    --app) app=${2:-}; shift 2 ;;
    *) echo "unknown argument '$1'" >&2; exit 1 ;;
  esac
done
case $app in
  stable|beta|none) ;;
  *) echo "--app must be stable or beta, not '$app'" >&2; exit 1 ;;
esac

root=$(cd "$(dirname "$0")/.." && pwd)
python3 "$root/scripts/docs/check_tokens.py" "$root/apps/desktop/src/renderer/src/styles/tokens.css" "$root/docs/assets/css/site.css"

site=$root/site
repo=$site/repo
pages_url=${PAGES_URL:-https://developer-simon.github.io/finance-mosaix}
app_id=io.github.developer_simon.finance_mosaix
key_file=$root/flatpak/repo-signing-key.asc

# The repo comes first: the docs show the download links only for branches that exist.
repo_tmp=$root/.cache/repo
flatpak_config=$root/.cache/flatpak.yml
rm -rf "$site" "$repo_tmp"
mkdir -p "$root/.cache"
"$root/flatpak/publish-repo.sh" "$app" "$repo_tmp"

has_stable=false
has_beta=false
fingerprint=
if [ -d "$repo_tmp" ]; then
  refs=$(ostree refs --repo="$repo_tmp")
  if grep -qxF "app/$app_id/x86_64/stable" <<<"$refs"; then has_stable=true; fi
  if grep -qxF "app/$app_id/x86_64/beta" <<<"$refs"; then has_beta=true; fi
  keys=$(gpg --show-keys --with-colons "$key_file")
  fingerprint=$(awk -F: '$1 == "fpr" { print $10; exit }' <<<"$keys")
fi
printf 'flatpak:\n  stable: %s\n  beta: %s\n  fingerprint: "%s"\n' "$has_stable" "$has_beta" "$fingerprint" >"$flatpak_config"

(cd "$root/docs" && bundle exec jekyll build -d "$site" --config "_config.yml,$flatpak_config")
npx --yes pagefind@1.6.0 --site "$site"

if [ ! -d "$repo_tmp" ]; then
  echo "No Flatpak repo published yet"
  python3 "$root/scripts/docs/check_site.py" "$site" "$root/docs"
  exit 0
fi
mv "$repo_tmp" "$repo"
gpg_key=$(gpg --dearmor <"$key_file" | base64 -w0)

install -m644 "$root/apps/desktop/build/icons/128x128.png" "$site/icon.png"

cat >"$site/finance-mosaix.flatpakrepo" <<EOF
[Flatpak Repo]
Title=Finance mosaix
Url=$pages_url/repo/
Homepage=https://github.com/Developer-Simon/finance-mosaix
Comment=Household budget with Excel import and reports
Icon=$pages_url/icon.png
GPGKey=$gpg_key
EOF

# One .flatpakref per branch that exists; installing it adds the remote 'finance-mosaix' and pulls the
# runtime from Flathub.
write_flatpakref() { # file branch title
  cat >"$site/$1" <<EOF
[Flatpak Ref]
Name=$app_id
Branch=$2
Title=$3
Url=$pages_url/repo/
SuggestRemoteName=finance-mosaix
RuntimeRepo=https://dl.flathub.org/repo/flathub.flatpakrepo
IsRuntime=false
Homepage=https://github.com/Developer-Simon/finance-mosaix
Icon=$pages_url/icon.png
GPGKey=$gpg_key
EOF
}
if $has_stable; then write_flatpakref finance-mosaix.flatpakref stable "Finance mosaix"; fi
if $has_beta; then write_flatpakref finance-mosaix-beta.flatpakref beta "Finance mosaix (beta)"; fi

python3 "$root/scripts/docs/check_site.py" "$site" "$root/docs"

echo "$refs"
du -sh "$site"
