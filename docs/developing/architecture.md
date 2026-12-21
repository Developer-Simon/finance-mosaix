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

### Statement import

A statement import has three steps: read, plan and commit. The first two write nothing. Each uploaded PDF is read into a session and rejected with one reason when it cannot be read.

{% raw %}
```mermaid
flowchart LR
  UI["Renderer"] -->|"POST .../statement-imports/:importId/files, raw PDF"| Route["routes/statements.ts"]
  Route -->|"1 Lesen: readStatement"| Read["parser, balance check"]
  Read --> Sess["Import session in memory"]
  Sess -->|"2 POST .../preview: planStatements"| Plan["compares with the bookings"]
  Sess -->|"3 POST .../commit: commitStatements"| Commit["one undo step"]
  Commit -->|"first: backup of the book file"| Backup[("backups/id")]
  Commit --> DB[("Book database")]
```
{% endraw %}

The reader and the parsers are in `packages/core/src/statements/`. The supported documents are the comdirect Finanzreport, the Trade Republic Kontoauszug, and the Scalable Capital Verrechnungskonto and Tagesgeld statements. The parsers share their text helpers in `parsers/text.ts`. A statement account has a `kind` that is `null` when the document does not show it; the user then chooses the kind in the accounts step. A PDF that is not a statement of a known bank is rejected with `unsupported`. The desktop smoke test uploads a generated PDF and expects exactly this answer, which also proves that the text layer of the packaged server can be read.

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

## Adding a new bank

A bank is added in four places. The parser turns the text of its PDF into accounts and lines, and the fixture and the test prove that it works.

1. **Parser.** Create `packages/core/src/statements/parsers/<bank>.ts` with an object that implements `StatementParser` from `types.ts`. `detect(lines)` returns true only for the layout of this bank, so that other PDFs fall through to the next parser. `parse(lines)` returns a `ParsedStatement`: the accounts with their IBAN, kind, period, opening and closing balance in cents, and their lines. A rejection throws `StatementRejectedError` with the reason, the page and the line, never with the text. `comdirect.ts` is the reference.
2. **Fixture.** Add a generator in `scripts/pdf-anonymize/synthetic/<bank>.ts`, following `comdirect.ts`, and register it in `make-fixtures.ts`. Each bank gets three variants, `ok`, `truncated` and `balance-error`, which produce a `.pdf`, an `.items.json` and a `.layout.txt` in `packages/core/test/fixtures/statements/<bank>/`. All data is invented. The drift test in `scripts/pdf-anonymize/test/fixtures-drift.test.ts` checks that the committed files match the generator, and it counts them, so update its expected count with the new files.
3. **Registry.** Add the parser to the `PARSERS` array in `packages/core/src/statements/parsers/index.ts`. The first parser whose `detect` returns true is used, so place a more specific layout before a more general one.
4. **Tests.** Add cases to `packages/core/test/statement-read.test.ts`: the `ok` fixture is read, the other two variants are rejected with `balance_mismatch` and `truncated`. If the new bank is the one that the test uses as an example of an unsupported bank, pick another one.

## Where to look

- Rules for bookings and undo: `packages/core/src/ledger/`.
- Accounts with their bank account (pairs): `packages/core/src/balances/accountPairs.ts`, with the rules in [Data model](data-model.md#accounts-with-one-bank-account).
- Excel import: `packages/core/src/import/`. The backup and the commit are in `commit.ts`.
- Excel export: `packages/core/src/export/`.
- Bank statements (PDF): `packages/core/src/statements/`, with the parsers in `parsers/`. The routes are in `packages/server/src/routes/statements.ts`.
- Reports: `packages/core/src/analytics/`.
- Book files, passwords and backups: `packages/core/src/books/` and `packages/core/src/db/`.
- Error codes: `packages/core/src/errors.ts` and `packages/server/src/http-errors.ts`.
- Data model: [Data model](data-model.md). HTTP routes: [HTTP API](api.md).
