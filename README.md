# Finance mosaix

<img src="legacy/electron/assets/icon.png" alt="Finance mosaix icon" width="100" align="right">

Finance mosaix is being rebuilt as a household budget book for the desktop (Electron, Node.js, SQLite), with a spreadsheet-style transaction table, Excel import and export, and reports.

The previous version (Python, Streamlit, DuckDB) lives unchanged in [`legacy/`](legacy/README.md).

## Development

    npm install
    npm test
    npm run dev

`npm run dev` starts the app in development mode. Its data is stored in `.dev-data/` (not versioned).

The smoke test builds the app, starts the embedded server and checks `/api/health`:

    npm run smoke -w @mosaix/desktop

On Linux without a display: `xvfb-run -a npm run smoke -w @mosaix/desktop -- --no-sandbox`.
