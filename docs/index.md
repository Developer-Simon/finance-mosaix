---
title: "What is Finance mosaix?"
redirect_from:
  - /cli/
  - /dashboard/
---

{% include hero.html %}

<div class="entry-cards">
  <a class="entry-card" href="{{ '/using/installation.html' | relative_url }}">
    <span class="entry-card__icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>
    </span>
    <strong>Install</strong>
    <span>Linux (Flatpak) and Windows</span>
  </a>
  <a class="entry-card" href="{{ '/using/transactions.html' | relative_url }}">
    <span class="entry-card__icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M9 4v16"/></svg>
    </span>
    <strong>Use</strong>
    <span>Bookings, Excel, reports</span>
  </a>
  <a class="entry-card" href="{{ '/developing/architecture.html' | relative_url }}">
    <span class="entry-card__icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m8 7-5 5 5 5"/><path d="m16 7 5 5-5 5"/><path d="m14 4-4 16"/></svg>
    </span>
    <strong>Develop</strong>
    <span>Architecture and API</span>
  </a>
</div>

## What is Finance mosaix?

Finance mosaix is a household budget book for people who already keep their budget in Excel. It is a desktop app with a spreadsheet-style grid for bookings, Excel import and export for your existing ledgers, and reports for the months and years you care about. The sidebar lists the pages: bookings, categories, import, export, and the reports.

It does not connect to your bank, it does not use a cloud service, and the Flatpak build has no network access. Your data stays on your computer.

## How your data is stored

- Each book is one file. You can encrypt a book with a password.
- Finance mosaix makes a backup before every import.
- Excel stays usable in both directions: you can import a ledger, and you can export the book back to Excel.

```mermaid
flowchart LR
  Excel <-->|import and export| App
  App <-->|reads and writes| Book[(Book file)]
```

## Language

The app is available in German and English. The documentation is in English.

## About

Finance mosaix is released under the MIT License, see `LICENSE` in the repository. The predecessor of the app is kept in `legacy/`.
