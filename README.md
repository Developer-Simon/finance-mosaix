# Finance mosaix

<img src="legacy/electron/assets/icon.png" alt="Finance mosaix icon" width="100" align="right">

Finance mosaix is being rebuilt as a household budget book for the desktop (Electron, Node.js, SQLite), with a spreadsheet-style transaction table, Excel import and export, and reports.

The previous version (Python, Streamlit, DuckDB) lives unchanged in [`legacy/`](legacy/README.md).

## Installation

- **Linux (Flatpak):** from <https://developer-simon.github.io/finance-mosaix/install/>, with updates through `flatpak update`.
- **Windows:** the installer from the [latest release](https://github.com/Developer-Simon/finance-mosaix/releases/latest).

Both appear with the first release after this packaging was merged and the signing key was set up ([flatpak/README.md](flatpak/README.md)).

## Documentation

The user and developer documentation is at <https://developer-simon.github.io/finance-mosaix/>.

## Development

Setup and the build steps are described in [developing/setup](https://developer-simon.github.io/finance-mosaix/developing/setup.html).

    npm install
    npm test
    npm run dev

`npm run dev` starts the app in development mode. Its data is stored in `.dev-data/` (not versioned).

The smoke test builds the app, starts the embedded server, checks `/api/health`, then creates an encrypted book and exports it:

    npm run smoke -w @mosaix/desktop

On Linux without a display: `xvfb-run -a npm run smoke -w @mosaix/desktop -- --no-sandbox`.
