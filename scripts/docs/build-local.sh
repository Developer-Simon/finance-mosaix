#!/usr/bin/env bash
# Builds the documentation site like GitHub Pages does, into <repo>/site-docs.
#
# Usage: scripts/docs/build-local.sh [--serve]
#
# Runs Jekyll in a Ruby container (podman or docker), so no Ruby is needed on
# the host. Gems live in the named volume mosaix-docs-gems. The base URL is
# /finance-mosaix like on GitHub Pages, so the site is served from a parent
# directory: .cache/serve/finance-mosaix links to site-docs.
# Pagefind builds the search index as the Pages workflow does. --serve keeps
# the server running at http://127.0.0.1:4000/finance-mosaix/ until Ctrl-C.
set -euo pipefail

serve=0
for arg in "$@"; do
  case "$arg" in
    --serve) serve=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

root="$(cd "$(dirname "$0")/../.." && pwd)"
engine="$(command -v podman || command -v docker || true)"
[ -n "$engine" ] || { echo "podman or docker required" >&2; exit 1; }

python3 "$root/scripts/docs/check_tokens.py" "$root/apps/desktop/src/renderer/src/styles/tokens.css" "$root/docs/assets/css/site.css" "$root/pages/install/index.html"

mkdir -p "$root/.cache" "$root/site-docs"
# Override the URL in the Jekyll config so local redirects point at the local server
# instead of https://developer-simon.github.io, allowing deep-link tests to work
local_url="${DOCS_LOCAL_URL:-http://127.0.0.1:4000}"
printf 'url: "%s"\n' "$local_url" > "$root/.cache/docs-local.yml"
"$engine" run --rm \
  -v "$root:/repo:Z" \
  -v mosaix-docs-gems:/usr/local/bundle \
  -w /repo/docs \
  -e JEKYLL_ENV=production \
  docker.io/library/ruby:3.3 \
  sh -c 'bundle install --quiet && bundle exec jekyll build --source /repo/docs --destination /repo/site-docs --baseurl /finance-mosaix --config _config.yml,/repo/.cache/docs-local.yml'

npx --yes pagefind@1.6.0 --site "$root/site-docs"
python3 "$root/scripts/docs/check_site.py" "$root/site-docs" "$root/docs"

port="${local_url##*:}"
port="${port%%/*}"
echo
echo "Built into $root/site-docs"
if [ "$serve" = 1 ]; then
  mkdir -p "$root/.cache/serve"
  ln -sfn ../../site-docs "$root/.cache/serve/finance-mosaix"
  echo "Serving at http://127.0.0.1:$port/finance-mosaix/ (Ctrl-C to stop)"
  exec python3 -m http.server --bind 127.0.0.1 -d "$root/.cache/serve" "$port"
fi
echo "Serve it with: scripts/docs/build-local.sh --serve, or"
echo "  python3 -m http.server --bind 127.0.0.1 -d $root/.cache/serve $port"
echo "Then open http://127.0.0.1:$port/finance-mosaix/"
