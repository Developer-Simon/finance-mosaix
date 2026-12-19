"""Tests for check_tokens.py. Each test writes a mini CSS tree to a temp dir."""
from __future__ import annotations

import shutil
import tempfile
import unittest
from pathlib import Path

from check_tokens import check

LIGHT = {
    "--bg": "#f5f5f7", "--surface": "#ffffff", "--text": "#1d1d1f", "--text-2": "#6e6e73",
    "--text-3": "#a1a1a6", "--line": "rgba(0,0,0,.08)", "--line-strong": "rgba(0,0,0,.14)",
    "--accent": "#4F46E5", "--accent-soft": "rgba(79,70,229,.12)", "--brand-pink": "#EC4899",
    "--warn": "#b25000", "--warn-soft": "rgba(178,80,0,.12)", "--danger": "#d70015",
    "--danger-soft": "rgba(215,0,21,.10)", "--radius": "10px",
}
DARK = {
    "--bg": "#1c1c1e", "--surface": "#232325", "--text": "#f5f5f7", "--text-2": "#a1a1a6",
    "--text-3": "#6e6e73", "--line": "rgba(255,255,255,.08)", "--line-strong": "rgba(255,255,255,.16)",
    "--accent": "#818CF8", "--accent-soft": "rgba(129,140,248,.20)", "--brand-pink": "#EC4899",
    "--warn": "#ff9f0a", "--warn-soft": "rgba(255,159,10,.16)", "--danger": "#ff453a",
    "--danger-soft": "rgba(255,69,58,.16)", "--radius": "10px",
}


def _decl(d: dict[str, str]) -> str:
    return " ".join(f"{k}: {v};" for k, v in d.items())


def _tokens(light: dict, dark: dict) -> str:
    return (f":root {{ {_decl(light)} }}\n"
            f"@media (prefers-color-scheme: dark) {{\n  :root {{ {_decl(dark)} }}\n}}\n")


def _site(light: dict, dark_media: dict, dark_attr: dict) -> str:
    return (f":root {{ {_decl(light)} }}\n"
            f'@media (prefers-color-scheme: dark) {{ :root:not([data-theme="light"]) {{ {_decl(dark_media)} }} }}\n'
            f'pre {{ color: var(--text); }}\n'
            f':root[data-theme="dark"] {{ {_decl(dark_attr)} }}\n')


def _install(light: dict, dark: dict) -> str:
    return (f"<html><head><style>\n:root {{ {_decl(light)} }}\n"
            f"@media (prefers-color-scheme: dark) {{ :root {{ {_decl(dark)} }} }}\n"
            f"</style></head><body></body></html>\n")


class CheckTokensTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)

    def _run(self, tokens: str, site: str, install: str) -> list[str]:
        paths = []
        for name, text in (("tokens.css", tokens), ("site.css", site), ("index.html", install)):
            p = self.tmp / name
            p.write_text(text, encoding="utf-8")
            paths.append(p)
        return check(*paths)

    def test_matching_tokens_pass(self) -> None:
        findings = self._run(_tokens(LIGHT, DARK), _site(LIGHT, DARK, DARK), _install(LIGHT, DARK))
        self.assertEqual(findings, [])

    def test_last_declaration_without_semicolon(self) -> None:
        tokens = _tokens(LIGHT, DARK).replace(" --radius: 10px;", " --radius: 10px", 1)
        findings = self._run(tokens, _site(LIGHT, DARK, DARK), _install(LIGHT, DARK))
        self.assertEqual(findings, [])

    def test_light_drift_reported(self) -> None:
        drifted = {**LIGHT, "--accent": "#000001"}
        findings = self._run(_tokens(LIGHT, DARK), _site(drifted, DARK, DARK), _install(LIGHT, DARK))
        hit = [f for f in findings if "--accent" in f]
        self.assertTrue(hit, findings)
        self.assertIn("#4f46e5", hit[0].lower())
        self.assertIn("#000001", hit[0])

    def test_dark_drift_reported_for_media_and_data_theme(self) -> None:
        drifted = {**DARK, "--accent": "#000002"}
        findings = self._run(_tokens(LIGHT, DARK), _site(LIGHT, drifted, DARK), _install(LIGHT, DARK))
        self.assertTrue(any("media" in f or "prefers-color-scheme" in f for f in findings if "--accent" in f),
                        findings)
        findings = self._run(_tokens(LIGHT, DARK), _site(LIGHT, DARK, drifted), _install(LIGHT, DARK))
        self.assertTrue(any("data-theme" in f for f in findings if "--accent" in f), findings)

    def test_low_contrast_reported(self) -> None:
        low = {**LIGHT, "--text-2": "#f0f0f0"}
        findings = self._run(_tokens(LIGHT, DARK), _site(low, DARK, DARK), _install(LIGHT, DARK))
        self.assertTrue(any("contrast" in f and "--text-2" in f for f in findings), findings)


if __name__ == "__main__":
    unittest.main()
