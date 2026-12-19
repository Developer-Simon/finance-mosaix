---
title: "Installing and updating"
redirect_from: /installation/
---

# Installing and updating

Finance mosaix runs on Linux as a Flatpak and on Windows from an installer.

## Linux (Flatpak)

Open the [install page]({{ site.url }}{{ site.baseurl }}/install/) and click the install button. This downloads a small `finance-mosaix.flatpakref` file. Open it, and GNOME Software or KDE Discover installs the app. Flatpak must be available on your system. If it is not, see [flathub.org/setup](https://flathub.org/setup).

You can also install from a terminal:

```
flatpak install --user {{ site.url }}{{ site.baseurl }}/finance-mosaix.flatpakref
flatpak run io.github.developer_simon.finance_mosaix
```

Updates arrive through the same channel. Run `flatpak update` to get the newest version.

The install page also offers a beta channel with pre-releases. Beta builds can have rough edges, so back up your books first. To return to the stable version, run `flatpak make-current --user io.github.developer_simon.finance_mosaix stable`.

To remove the app, run `flatpak uninstall --user io.github.developer_simon.finance_mosaix`. The app data in `~/.var/app/io.github.developer_simon.finance_mosaix` stays on disk unless you add `--delete-data`. That option also deletes your books.

## Windows

Download the installer from the [latest release](https://github.com/Developer-Simon/finance-mosaix/releases/latest) on GitHub and run it.

The installer is not signed yet, so Windows SmartScreen shows a warning that it protected your PC. Choose the option to show more information, then the option to run the installer anyway.

The installer asks for an installation folder. You can keep the default or pick another one.

To remove the app, use Apps in the Windows Settings and select Finance mosaix.
