---
title: "Releases"
---

# Releases

What is new in the current version of Finance mosaix. Earlier versions and the full lists of changes are in the [Release history](release-history.md).

{% assign release = site.data.latest_release %}
## Version {{ release.version }}

{{ release.date }} · [Release page]({{ release.url }})

{% if release.brief %}{{ release.brief | markdownify }}{% else %}{{ release.body | markdownify }}{% endif %}
