<div align="center">

<img src="apps/desktop/build/icon.svg" alt="" width="96">

# Finance mosaix

**Your budget spreadsheet, now an app.**

A household budget book for the desktop, on Linux and Windows.<br>
Your data stays on your computer, encrypted if you want.

[Documentation](https://developer-simon.github.io/finance-mosaix/) ·
[Installation](#installation) ·
[Development](#development)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png">
  <img src="docs/images/overview.png" alt="The overview page with income, expenses, savings, a chart per month and expenses by category (demo data)" width="900">
</picture>

</div>

## Why Finance mosaix?

A budget in Excel is quick to type into and yours to keep. Comparing months, splitting a receipt or protecting the file takes more work there. Finance mosaix keeps the spreadsheet way of working and adds those.

- **Type like in a spreadsheet.** A grid for bookings, a monthly matrix by category, formulas such as `=-145-500`, pasting from Excel, undo and redo.
- **Bring your ledger with you.** Import your Excel workbooks and review the changes before they are applied.
- **Take it back out.** Create a yearly Excel ledger with formulas and a monthly overview.
- **See where the money goes.** Overview, trend and cash flow, including what you took from reserves.
- **Keep it private.** No bank connection and no cloud. Each budget book is one file, which you can protect with a password.

The app is available in English and German.

## Installation

- **Linux (Flatpak):** see [Installing on Linux](https://developer-simon.github.io/finance-mosaix/using/installation-linux.html),, with updates through `flatpak update`.
- **Windows:** the installer from the [latest release](https://github.com/Developer-Simon/finance-mosaix/releases/latest). It is not signed yet, so SmartScreen shows a warning.

Both downloads appear with the first release, which is not published yet. Until then you can [run the app from source](#development).

## Documentation

The [documentation](https://developer-simon.github.io/finance-mosaix/) covers [using the app](https://developer-simon.github.io/finance-mosaix/using/first-book.html), [passwords and backups](https://developer-simon.github.io/finance-mosaix/operating/passwords-backups.html) and the [architecture](https://developer-simon.github.io/finance-mosaix/developing/architecture.html).

## Development

Built with Electron, Node.js, React and SQLite. With Node.js 24:

    npm install
    npm test
    npm run dev

`npm run dev` starts the app in development mode. Its data is stored in `.dev-data/` (not versioned). The smoke test and the other build steps are described in [developing/setup](https://developer-simon.github.io/finance-mosaix/developing/setup.html).

The previous version (Python, Streamlit, DuckDB) lives unchanged in [`legacy/`](legacy/README.md).

## License

[MIT](LICENSE)
