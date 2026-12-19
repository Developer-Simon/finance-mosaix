---
title: "Installing on Linux"
redirect_from: /install/
---

# Installing on Linux

On Linux, Finance mosaix is installed as a Flatpak from its own repository, so updates arrive like for any other app. It needs Flatpak. If your distribution does not have it yet, see [flathub.org/setup](https://flathub.org/setup).
{% if site.flatpak.stable %}
## Install

[Install]({{ site.url }}{{ site.baseurl }}/finance-mosaix.flatpakref){: .btn .btn--primary}

The button downloads a small `finance-mosaix.flatpakref` file. Open it, and GNOME Software or KDE Discover installs the app.

You can also install from a terminal:

```
flatpak install --user {{ site.url }}{{ site.baseurl }}/finance-mosaix.flatpakref
flatpak run io.github.developer_simon.finance_mosaix
```

Run `flatpak update` to get the newest version.
{% else %}
## Not published yet

The Flatpak is published with the first release. Until then you can [run the app from source](../developing/setup.md).
{% endif %}{% if site.flatpak.beta %}
## Beta

The beta channel has pre-releases for testing new features. They can have rough edges, so back up your books first.

```
flatpak install --user {{ site.url }}{{ site.baseurl }}/finance-mosaix-beta.flatpakref
```

To return to the stable version, run `flatpak make-current --user io.github.developer_simon.finance_mosaix stable`.
{% endif %}
## Removing the app

Run `flatpak uninstall --user io.github.developer_simon.finance_mosaix`. The app data in `~/.var/app/io.github.developer_simon.finance_mosaix` stays on disk unless you add `--delete-data`. That option also deletes your books.
{% if site.flatpak.fingerprint %}
## Signing key

The repository is signed with the key `{{ site.flatpak.fingerprint }}`.
{% endif %}