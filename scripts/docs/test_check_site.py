"""Tests for check_site.py. Each test builds a mini site and docs tree."""
from __future__ import annotations

import shutil
import tempfile
import unittest
from pathlib import Path

from check_site import check

REDIRECTS = {
    "installation/index.html": "/finance-mosaix/using/installation.html",
    "architecture/index.html": "/finance-mosaix/developing/architecture.html",
    "data-flow/index.html": "/finance-mosaix/developing/architecture.html",
    "cli/index.html": '/finance-mosaix/"',
    "dashboard/index.html": '/finance-mosaix/"',
}

NAV = """- title: Using
  items:
    - title: Installation
      url: using/installation.md
"""


def _write(root: Path, rel: str, text: str) -> None:
    path = root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def _redirect_page(target: str) -> str:
    return f'<html><head><meta http-equiv="refresh" content="0; url={target}"></head><body>{target}</body></html>'


class CheckSiteTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.site = self.tmp / "site"
        self.docs = self.tmp / "docs"
        self.site.mkdir()
        self.docs.mkdir()
        _write(self.docs, "_data/nav.yml", NAV)
        _write(self.docs, "using/installation.md", "# Installation\n")
        _write(self.site, "index.html", '<html><body><a href="/finance-mosaix/using/installation.html">i</a></body></html>')
        _write(self.site, "using/installation.html",
               '<html><body><h2 id="setup">Setup</h2><a href="/finance-mosaix/">home</a></body></html>')
        for rel, target in REDIRECTS.items():
            _write(self.site, rel, _redirect_page(target))

    def _findings(self) -> list[str]:
        return check(self.site, self.docs)

    def test_clean_site_passes(self) -> None:
        self.assertEqual(self._findings(), [])

    def test_broken_link_reported(self) -> None:
        _write(self.site, "using/installation.html",
               '<html><body><a href="/finance-mosaix/missing.html">x</a></body></html>')
        findings = self._findings()
        self.assertTrue(any("using/installation.html" in f and "/finance-mosaix/missing.html" in f for f in findings),
                        findings)

    def test_broken_anchor_reported(self) -> None:
        _write(self.site, "index.html",
               '<html><body><a href="/finance-mosaix/using/installation.html#nope">x</a></body></html>')
        findings = self._findings()
        self.assertTrue(any("#nope" in f for f in findings), findings)

    def test_page_missing_from_nav_reported(self) -> None:
        _write(self.docs, "developing/architecture.md", "# Architecture\n")
        findings = self._findings()
        self.assertTrue(any(f.startswith("developing/architecture.md") and "nav.yml" in f for f in findings),
                        findings)

    def test_nav_entry_without_source_reported(self) -> None:
        _write(self.docs, "_data/nav.yml", NAV + "    - title: Gone\n      url: using/gone.md\n")
        findings = self._findings()
        self.assertTrue(any("using/gone.md" in f and "no source file" in f for f in findings), findings)

    def test_repo_and_install_are_skipped(self) -> None:
        _write(self.site, "repo/index.html", '<html><body><a href="/finance-mosaix/nope.html">x</a></body></html>')
        _write(self.site, "install/index.html",
               '<html><body><a href="/finance-mosaix/install/nope.html">x</a></body></html>')
        self.assertEqual(self._findings(), [])

    def test_redirects_present(self) -> None:
        _write(self.site, "cli/index.html", "<html><body>nothing here</body></html>")
        findings = self._findings()
        self.assertTrue(any(f.startswith("cli/index.html") for f in findings), findings)


if __name__ == "__main__":
    unittest.main()
