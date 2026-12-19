---
title: "Architecture"
redirect_from:
  - /architecture/
  - /data-flow/
---

# Architecture

Finance mosaix is split into three packages. Each one has one job, and the desktop shell only starts the server and shows the UI.

| Part | Location | Job |
|---|---|---|
| Core | `packages/core` (`@mosaix/core`) | Book files, the ledger rules, Excel import and export, and the reports. Has no HTTP code. |
| Server | `packages/server` (`@mosaix/server`) | A Fastify HTTP API on top of core. It keeps the undo history and the open import sessions per book. |
| Desktop | `apps/desktop` | An Electron shell. Its main process starts the server, creates the access token and opens the window. |

## Processes

The desktop app runs two processes that matter for the data. The Electron main process (`apps/desktop/src/main`) starts the server as an Electron `utilityProcess`. It passes the data directory, a token and the version through the environment. The token is 32 random bytes, hex encoded, and is created new each time the app starts. The server listens on `127.0.0.1` on a free port and reports that port back to the main process with a `ready` message.

The renderer, which shows the UI, talks to the server over HTTP. It gets the API base and the token from the main process through the `mosaix:connection` IPC handler, and it sends the token as a bearer token on every `/api` request. The server rejects any request whose host is not `127.0.0.1` or `localhost`, and any `/api` request without the right token. Saving files does not go through HTTP. The renderer sends the file through the `mosaix:save-file` IPC handler, and the main process shows the save dialog and writes the file.

In a packaged build the server also serves the renderer's static files, so the window loads the UI from the same origin as the API. During development the UI comes from a dev server, and the server accepts CORS requests from that one origin only.

{% raw %}
```mermaid
flowchart LR
  subgraph Desktop["Electron desktop app"]
    Main["Main process<br/>apps/desktop/src/main"]
    Renderer["Renderer<br/>the UI in the window"]
  end
  subgraph Server["utilityProcess: @mosaix/server"]
    Fastify["Fastify routes<br/>/api needs the bearer token"]
    Sessions["Per book: undo history<br/>and import sessions"]
  end
  Core["@mosaix/core"]
  Books[("Book files<br/>id.mosaix")]
  Main -->|"fork with token, data dir, version"| Fastify
  Fastify -->|"ready with port"| Main
  Renderer -->|"HTTP with bearer token"| Fastify
  Fastify --> Sessions
  Sessions --> Core
  Core --> Books
```
{% endraw %}

## Data flow

The three flows below all go through the same route, session and core layers. Only the core functions differ.

### Booking

Every change to a booking is one batch. The batch is applied atomically and recorded as one undo step.

{% raw %}
```mermaid
flowchart LR
  UI["Renderer"] -->|"POST /api/books/:id/transactions/batch"| Route["routes/ledger.ts"]
  Route -->|"history for the open book"| Hist["LedgerHistory.apply(ops)"]
  Hist -->|"one SQL transaction"| DB[("Book database")]
  Hist -->|"undo snapshot"| Undo["Undo and redo stacks"]
  Undo -->|"POST /undo or /redo"| Route
```
{% endraw %}

### Excel import

An import is a session with three steps. Nothing is written until the commit.

{% raw %}
```mermaid
flowchart LR
  UI["Renderer"] -->|"POST /api/books/:id/imports, raw .xlsx"| Up["parseWorkbook"]
  Up --> Sess["Import session in memory"]
  Sess -->|"POST .../preview"| Prev["previewImport<br/>compares with the bookings"]
  Sess -->|"POST .../commit"| Commit["commitImport"]
  Commit -->|"first: backup of the book file"| Backup[("backups/id")]
  Commit -->|"one undo step"| DB[("Book database")]
```
{% endraw %}

### Excel export

An export is a read. The server builds the workbook from the book and sends it back as a file, and it does not keep any state.

{% raw %}
```mermaid
flowchart LR
  UI["Renderer"] -->|"GET /api/books/:id/exports/:year/file"| Route["routes/exports.ts"]
  Route -->|"exportYear"| Core["@mosaix/core export"]
  Core -->|"read"| DB[("Book database")]
  Core -->|".xlsx bytes"| UI
```
{% endraw %}

## Where to look

- Rules for bookings and undo: `packages/core/src/ledger/`.
- Excel import: `packages/core/src/import/`. The backup and the commit are in `commit.ts`.
- Excel export: `packages/core/src/export/`.
- Reports: `packages/core/src/analytics/`.
- Book files, passwords and backups: `packages/core/src/books/` and `packages/core/src/db/`.
- Error codes: `packages/core/src/errors.ts` and `packages/server/src/http-errors.ts`.
- Data model: [Data model](data-model.md). HTTP routes: [HTTP API](api.md).
