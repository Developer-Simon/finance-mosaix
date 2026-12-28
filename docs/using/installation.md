---
title: "Installing and updating"
redirect_from: /installation/
---

# Installing and updating

Finance mosaix runs on Linux as a Flatpak and on Windows from an installer. On macOS, no package is published, so the app can only be built from source.

## Linux

{% if site.flatpak.stable %}
<p><a class="btn btn--primary" href="{{ site.url }}{{ site.baseurl }}/finance-mosaix.flatpakref">{% include icon-linux.svg %} Install</a></p>

The button downloads a small `finance-mosaix.flatpakref` file. Open it, and GNOME Software or KDE Discover installs the app.

Install from a terminal with:

```
flatpak install --user {{ site.url }}{{ site.baseurl }}/finance-mosaix.flatpakref
flatpak run io.github.developer_simon.finance_mosaix
```

{% else %}
### Not published yet

The Flatpak is published with the first release. Until then the app can be [run from source](../developing/setup.md).

{% endif %}
See [Flatpak details](installation-linux.md) for the requirements, updates and removal.

## Windows

<p><a class="btn btn--primary" href="{{ site.data.latest_release.windows_url }}">{% include icon-windows.svg %} Download for Windows</a></p>

The button downloads the installer of version {{ site.data.latest_release.version }}. Earlier versions are listed under [Release history](release-history.md).

The installer is not signed yet, so Windows SmartScreen shows a warning. Choose the option to show more information, then the option to run the installer anyway.

See [Windows details](installation-windows.md) for the installation folder, updates and removal.

## macOS

No package is published for macOS. To build the app from source, see [Build on macOS](../developing/setup.md#build-on-macos). This path is untested.
