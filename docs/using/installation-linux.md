---
title: "Flatpak details"
redirect_from: /install/
---

# Flatpak details

On Linux, Finance mosaix is installed as a Flatpak from its own repository, so updates arrive like for any other app. It needs Flatpak. If the distribution does not have it yet, see [flathub.org/setup](https://flathub.org/setup). The install button and the terminal commands are on [Installing and updating](installation.md#linux).
{% if site.flatpak.stable %}
## Updating

Run `flatpak update` to get the newest version.
{% endif %}{% if site.flatpak.beta %}
## Beta

The beta channel has pre-releases for testing new features. They can have rough edges, so back up the books first.

```
flatpak install --user {{ site.url }}{{ site.baseurl }}/finance-mosaix-beta.flatpakref
```

To return to the stable version, run `flatpak make-current --user io.github.developer_simon.finance_mosaix stable`.
{% endif %}
## Removing the app

Run `flatpak uninstall --user io.github.developer_simon.finance_mosaix`. The app data in `~/.var/app/io.github.developer_simon.finance_mosaix` stays on disk unless `--delete-data` is added. That option also deletes the books.
{% if site.flatpak.fingerprint %}
## Signing key

The repository is signed with the key `{{ site.flatpak.fingerprint }}`.
{% endif %}
