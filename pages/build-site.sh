#!/usr/bin/env bash
# Builds the whole GitHub Pages site into site/: the docs, the Flatpak repo and the install page.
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
python3 "$root/scripts/docs/check_tokens.py" "$root/apps/desktop/src/renderer/src/styles/tokens.css" "$root/docs/assets/css/site.css" "$root/pages/install/index.html"

site=$root/site
repo=$site/repo
pages_url=${PAGES_URL:-https://developer-simon.github.io/finance-mosaix}
app_id=io.github.developer_simon.finance_mosaix
key_file=$root/flatpak/repo-signing-key.asc

rm -rf "$site"
(cd "$root/docs" && bundle exec jekyll build -d "$site")
npx --yes pagefind@1.6.0 --site "$site"
python3 "$root/scripts/docs/check_site.py" "$site" "$root/docs"

"$root/flatpak/publish-repo.sh" "$app" "$repo"

if [ ! -d "$repo" ]; then
  echo "No Flatpak repo published yet, skipping the install page"
  exit 0
fi

refs=$(ostree refs --repo="$repo")
has_stable=false
has_beta=false
if grep -qxF "app/$app_id/x86_64/stable" <<<"$refs"; then has_stable=true; fi
if grep -qxF "app/$app_id/x86_64/beta" <<<"$refs"; then has_beta=true; fi

keys=$(gpg --show-keys --with-colons "$key_file")
fingerprint=$(awk -F: '$1 == "fpr" { print $10; exit }' <<<"$keys")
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

# The install page; the stable and beta sections only appear once there is such a branch.
page=$site/install/index.html
mkdir -p "$(dirname "$page")"
sed -e "s|@PAGES_URL@|$pages_url|g" -e "s|@FINGERPRINT@|$fingerprint|g" "$root/pages/install/index.html" >"$page"
if ! $has_stable; then sed -i '/<!-- stable -->/,/<!-- \/stable -->/d' "$page"; fi
if ! $has_beta; then sed -i '/<!-- beta -->/,/<!-- \/beta -->/d' "$page"; fi

echo "$refs"
du -sh "$site"
