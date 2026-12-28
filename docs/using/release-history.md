---
title: "Release history"
---

# Release history

All published versions and their changes, newest first. The files of each version are on its release page on GitHub.

{% for release in site.data.releases %}
## {{ release.version }}

{{ release.date }} · [Release page]({{ release.url }})

{{ release.body | markdownify }}
{% endfor %}
