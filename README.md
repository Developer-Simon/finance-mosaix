# Finance mosaix

<img src="legacy/electron/assets/icon.png" alt="Finance mosaix icon" width="100" align="right">

Finance mosaix wird gerade neu gebaut: ein Haushaltsbuch als Desktop-App (Electron, Node.js, SQLite), mit einer Buchungstabelle im Excel-Stil, Excel-Import und -Export und Auswertungen.

Der bisherige Stand (Python, Streamlit, DuckDB) liegt unverändert in [`legacy/`](legacy/README.md).

## Entwicklung

    npm install
    npm test
    npm run dev

`npm run dev` startet die App im Entwicklungsmodus. Die Daten liegen dann in `.dev-data/` (nicht versioniert).

Der Smoke-Test baut die App, startet den eingebetteten Server und prüft `/api/health`:

    npm run smoke -w @mosaix/desktop

Unter Linux ohne Display: `xvfb-run -a npm run smoke -w @mosaix/desktop -- --no-sandbox`.
