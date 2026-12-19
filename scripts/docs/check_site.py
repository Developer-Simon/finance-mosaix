#!/usr/bin/env python3
"""Checks a built documentation site.

Usage: check_site.py <site-dir> <docs-dir>

Reports broken internal links and anchors, navigation entries without a
source file, published pages missing from the navigation, a navigation
deeper than three levels, and redirect pages that do not point to their
target. Exit 1 with one finding per line on stderr, exit 0 when clean.
"""
from __future__ import annotations

import re
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

import yaml

BASEURL = "/finance-mosaix"
MAX_DEPTH = 3
UNPARSED_TOP = ("repo", "install", "pagefind")
REDIRECTS = {
    "installation/index.html": "/finance-mosaix/using/installation.html",
    "architecture/index.html": "/finance-mosaix/developing/architecture.html",
    "data-flow/index.html": "/finance-mosaix/developing/architecture.html",
    "cli/index.html": '/finance-mosaix/"',
    "dashboard/index.html": '/finance-mosaix/"',
}


class _Page(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.links: list[str] = []
        self.ids: set[str] = set()

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if a.get("id"):
            self.ids.add(a["id"])
        if tag == "a" and a.get("href"):
            self.links.append(a["href"])
        if tag in ("img", "script", "link") and (a.get("src") or (tag == "link" and a.get("href"))):
            if tag == "link" and a.get("rel") not in ("stylesheet", "icon", "apple-touch-icon"):
                return
            self.links.append(a.get("src") or a["href"])


def _parse(path: Path) -> _Page:
    p = _Page()
    p.feed(path.read_text(encoding="utf-8", errors="replace"))
    return p


def _resolve(site: Path, page: Path, href: str) -> tuple[Path | None, str]:
    """Maps a link on `page` to a file in `site` and its fragment.
    Returns (None, "") for links that leave the site."""
    parts = urlsplit(href)
    if parts.scheme or parts.netloc or href.startswith(("mailto:", "tel:", "javascript:")):
        return None, ""
    path = unquote(parts.path)
    if not path:
        return page, parts.fragment
    if path.startswith("/"):
        if not path.startswith(BASEURL + "/") and path != BASEURL:
            return None, ""
        target = site / path[len(BASEURL):].lstrip("/")
    else:
        target = page.parent / path
    if path.endswith("/") or target.is_dir():
        target = target / "index.html"
    return target.resolve(), parts.fragment


def _is_under(target: Path, site: Path, names: tuple[str, ...]) -> bool:
    try:
        return target.relative_to(site).parts[:1] in [(n,) for n in names]
    except ValueError:
        return False


def _nav_urls(items, depth: int, out: list[tuple[str, int]]) -> None:
    for item in items or []:
        if "url" in item:
            out.append((item["url"], depth))
        _nav_urls(item.get("children"), depth + 1, out)


def _front_matter(path: Path) -> str:
    text = path.read_text(encoding="utf-8", errors="replace")
    m = re.match(r"---\n(.*?)\n---", text, re.S)
    return m.group(1) if m else ""


def check(site: Path, docs: Path) -> list[str]:
    site, docs = site.resolve(), docs.resolve()
    findings: list[str] = []
    pages = {}
    for p in site.rglob("*.html"):
        rel = p.relative_to(site)
        if rel.parts[0] in UNPARSED_TOP or any(part.startswith("_") for part in rel.parts[:-1]):
            continue
        pages[p.resolve()] = _parse(p)

    for page, parsed in pages.items():
        rel = page.relative_to(site)
        for href in parsed.links:
            target, frag = _resolve(site, page, href)
            if target is None or _is_under(target, site, ("repo", "install")):
                continue
            if not target.exists():
                findings.append(f"{rel}: broken link {href}")
                continue
            if frag and target.suffix == ".html":
                tp = pages.get(target) or _parse(target)
                if frag not in tp.ids:
                    findings.append(f"{rel}: missing anchor {href} (#{frag})")

    for rel, needle in REDIRECTS.items():
        target = site / rel
        if not target.exists() or needle not in target.read_text(encoding="utf-8", errors="replace"):
            findings.append(f"{rel}: redirect does not contain {needle}")

    nav = yaml.safe_load((docs / "_data" / "nav.yml").read_text(encoding="utf-8")) or []
    urls: list[tuple[str, int]] = []
    for group in nav:
        _nav_urls(group.get("items"), 1, urls)
    listed = set()
    for url, depth in urls:
        listed.add(url)
        if not (docs / url).exists():
            findings.append(f"nav.yml: {url} has no source file")
        if depth > MAX_DEPTH:
            findings.append(f"nav.yml: {url} is deeper than {MAX_DEPTH} levels")

    for md in docs.rglob("*.md"):
        rel = md.relative_to(docs).as_posix()
        parts = rel.split("/")
        if any(part.startswith("_") for part in parts[:-1]) or "vendor" in parts[:-1]:
            continue
        if re.search(r"^redirect_to:", _front_matter(md), re.M):
            continue
        if rel not in listed:
            findings.append(f"{rel}: published but not in nav.yml")
    return findings


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    findings = check(Path(argv[1]), Path(argv[2]))
    for f in findings:
        print(f, file=sys.stderr)
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
