#!/usr/bin/env python3
"""Keeps the documentation colours in step with the desktop app.

Usage: check_tokens.py <tokens.css> <site.css> <install/index.html>

The light values of the desktop tokens file are the reference for the
light mode, and its dark values (inherited from the light ones) for the dark
mode. Every compared variable must carry the same value in site.css and in the
install page, in each dark block. Text tokens must reach a 4.5:1 contrast on
--bg and --surface in site.css. Exit 1 on drift or low contrast, exit 2 on
wrong usage.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

COMPARED = [
    "--bg", "--surface", "--text", "--text-2", "--text-3", "--line", "--line-strong",
    "--accent", "--accent-soft", "--brand-pink", "--warn", "--warn-soft", "--danger",
    "--danger-soft", "--radius",
]
CONTRAST_PAIRS = [(fg, bg) for fg in ("--text", "--text-2", "--link") for bg in ("--bg", "--surface")]
MIN_CONTRAST = 4.5

LIGHT_BLOCK = r":root\s*\{([^}]*)\}"
DARK_BLOCK = r"@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]*)\}\s*\}"
SITE_DARK_MEDIA = (r"@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*"
                   r':root:not\(\[data-theme="light"\]\)\s*\{([^}]*)\}\s*\}')
SITE_DARK_ATTR = r':root\[data-theme="dark"\]\s*\{([^}]*)\}'


def _norm(value: str) -> str:
    return re.sub(r"\s+", "", value).lower()


def _decls(body: str) -> dict[str, str]:
    return {k: _norm(v) for k, v in re.findall(r"(--[\w-]+)\s*:\s*([^;]+?)\s*(?:;|$)", body)}


def _block(css: str, pattern: str) -> dict[str, str]:
    m = re.search(pattern, css, re.S)
    return _decls(m.group(1)) if m else {}


def _hex(value: str) -> tuple[float, float, float] | None:
    m = re.fullmatch(r"#([0-9a-f]{3}|[0-9a-f]{6})", value or "")
    if not m:
        return None
    h = m.group(1)
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def _lum(rgb: tuple[float, float, float]) -> float:
    lin = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def _resolve(tokens: dict[str, str], name: str) -> str | None:
    value = tokens.get(name)
    for _ in range(5):
        m = re.fullmatch(r"var\((--[\w-]+)\)", value or "")
        if not m:
            break
        value = tokens.get(m.group(1))
    return value


def _compare(file: str, mode: str, expected: dict[str, str], actual: dict[str, str], findings: list[str]) -> None:
    for name in COMPARED:
        if name not in actual:
            findings.append(f"{file}: {mode}: {name} missing")
        elif actual[name] != expected.get(name):
            findings.append(f"{file}: {mode}: {name} is {actual[name]}, expected {expected.get(name)}")


def _contrast(file: str, mode: str, tokens: dict[str, str], findings: list[str]) -> None:
    for fg, bg in CONTRAST_PAIRS:
        a, b = _hex(_resolve(tokens, fg)), _hex(_resolve(tokens, bg))
        if a is None or b is None:
            continue
        la, lb = sorted((_lum(a), _lum(b)), reverse=True)
        ratio = (la + 0.05) / (lb + 0.05)
        if ratio < MIN_CONTRAST:
            findings.append(f"{file}: {mode}: contrast {fg} on {bg} is {ratio:.2f}:1, needs {MIN_CONTRAST}:1")


def check(tokens_path: Path, site_path: Path, install_path: Path) -> list[str]:
    findings: list[str] = []
    tokens_css = tokens_path.read_text(encoding="utf-8")
    light = _block(tokens_css, LIGHT_BLOCK)
    expected_light = light
    expected_dark = {**light, **_block(tokens_css, DARK_BLOCK)}

    site_css = site_path.read_text(encoding="utf-8")
    site_light = {**_block(site_css, LIGHT_BLOCK)}
    site_modes = {
        "light": site_light,
        "dark (prefers-color-scheme)": {**site_light, **_block(site_css, SITE_DARK_MEDIA)},
        "dark (data-theme)": {**site_light, **_block(site_css, SITE_DARK_ATTR)},
    }
    site_name = site_path.name
    _compare(site_name, "light", expected_light, site_light, findings)
    for mode, values in site_modes.items():
        if mode != "light":
            _compare(site_name, mode, expected_dark, values, findings)
        _contrast(site_name, mode, values, findings)

    html = install_path.read_text(encoding="utf-8")
    style = "\n".join(re.findall(r"<style[^>]*>(.*?)</style>", html, re.S))
    install_light = _block(style, LIGHT_BLOCK)
    install_dark = {**install_light, **_block(style, DARK_BLOCK)}
    _compare(install_path.name, "light", expected_light, install_light, findings)
    _compare(install_path.name, "dark (prefers-color-scheme)", expected_dark, install_dark, findings)
    return findings


def main(argv: list[str]) -> int:
    if len(argv) != 4:
        print(__doc__, file=sys.stderr)
        return 2
    paths = [Path(a) for a in argv[1:]]
    if not all(p.is_file() for p in paths):
        print(__doc__, file=sys.stderr)
        return 2
    findings = check(*paths)
    for f in findings:
        print(f, file=sys.stderr)
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
