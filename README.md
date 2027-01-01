<div align="center">

<img src="apps/desktop/build/icon.svg" alt="" width="96">

# Finance mosaix

**A budget spreadsheet, now an app.**

A household budget book for the desktop, on Linux and Windows.<br>
Data stays on the computer unless the optional assistant is used.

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
- **Bring existing ledgers along.** Import Excel workbooks and review the changes before they are applied.
- **Import bank statements.** Read PDF statements of comdirect, Trade Republic and Scalable Capital, and review the bookings before they are applied.
- **Check the balances.** Compare the bank balance of each month with the bookings.
- **Track fixed-term deposits.** Fixed-term deposits and savings accounts with their interest. Raisin deposit confirmations are read during the PDF import.
- **Follow a portfolio.** Securities with purchases, sales, dividends and monthly prices. Settlements and depot statements of Trade Republic and Scalable Capital are read during the PDF import.
- **Take it back out.** Create a yearly Excel ledger with formulas and a monthly overview.
- **See where the money goes.** Overview, trend and cash flow, including what was taken from reserves.
- **Optional assistant.** A chat agent that is connected by hand can suggest categories and booking texts. It is off by default.
- **Keep it private.** No bank connection and no cloud service. Data stays on the computer unless the optional assistant is used. Each budget book is one file, which can be protected with a password.

The app is available in English and German.

## Installation

- **Linux (Flatpak):** see [Installing on Linux](https://developer-simon.github.io/finance-mosaix/using/installation.html#linux), with updates through `flatpak update`.
- **Windows:** the installer from the [latest release](https://github.com/Developer-Simon/finance-mosaix/releases/latest). It is not signed yet, so SmartScreen shows a warning.
- **macOS:** no package is published. Build from source, untested: see [Build on macOS](https://developer-simon.github.io/finance-mosaix/developing/setup.html#build-on-macos).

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
