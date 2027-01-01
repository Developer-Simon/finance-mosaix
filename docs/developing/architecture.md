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

The reader and the parsers are in `packages/core/src/statements/`. The supported documents are the comdirect Finanzreport, the Trade Republic Kontoauszug, and the Scalable Capital Verrechnungskonto and Tagesgeld statements. The parsers share their text helpers in `parsers/text.ts`. A statement account has a `kind` that is `null` when the document does not show it; the user then chooses the kind in the accounts step. A PDF that is neither a statement of a known bank, a Raisin deposit confirmation nor a broker document is rejected with `unsupported`. The desktop smoke test uploads a generated PDF and expects exactly this answer, which also proves that the text layer of the packaged server can be read.

The Raisin deposit confirmation is read by `parsers/raisin.ts`, next to the bank parsers. It is not in `PARSERS`. `readStatement` tries it before the bank parsers, and it returns a `DepositConfirmation` (bank, contract reference, principal, rate, months, start and maturity) instead of accounts. The confirmation parser has no balance check.

Broker documents are read by the parsers in `packages/core/src/documents/parsers/`. Every parser returns a `BrokerDocument`. `evaluateDocuments` in `documents/plan.ts` compares them with the portfolio, the statements and the decisions without writing anything, and the commit uses the same evaluation.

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

### Assistant

The assistant is optional and off by default. The app does not call a language model. A chat agent that is already installed connects to the app through a local socket and an MCP server. The app keeps one conversation with at most one agent. The conversation lives in memory and is lost when the book is closed. Consent, the released fields and the notes are stored in the book.

{% raw %}
```mermaid
flowchart LR
  UI["Renderer<br/>assistant panel"] -->|"/api/books/:id/assistant, bearer token"| Routes["routes/assistant-chat.ts"]
  Routes --> Conv["Conversation<br/>@mosaix/core/assistant"]
  Conv -->|"AssistantConnector"| Conn["McpConnector<br/>server/src/assistant/connector.ts"]
  Conn --> Mcp["serveMcp<br/>MCP server (mcp.ts)"]
  Mcp --> Sock["Socket<br/>listener.ts, checks the secret"]
  Sock --> Proxy["Proxy<br/>proxy.ts, stdio to socket"]
  Agent["Chat agent<br/>starts the proxy"] -->|"stdio"| Proxy
```
{% endraw %}

**Sending.** The socket is created when the assistant is switched on. Its path and a secret are written to `connection.json` and to the MCP configuration, both with mode `0600`, in the directory of the endpoint. The proxy reads `connection.json` and sends the secret as the first line. The listener compares it in constant time and closes any connection that does not match, or that sends no complete first line of at most 200 bytes within 2 seconds. Only then the MCP server takes over the socket.

**Output.** Everything the agent receives about transactions goes through `projectRows`, which keeps only the released fields, and through `maskText`, which replaces IBANs, card numbers and digit strings of eight or more digits with `•••`. Category paths and earlier bookings are masked too. The notes returned by `recall` are not masked. The user is told so, see [Limits](../using/assistant.md#limits).

**Long poll.** `wait_for_message` holds the call until the user sends a message. After 50 seconds without a message it returns with the text that no message is there yet, and the agent calls it again. A second `wait_for_message` while one runs is answered without waiting. An agent without an open `wait_for_message` call is marked as not responding after 30 seconds, or after 120 seconds while a message is unanswered. Claude Code is the only agent that is not disconnected after 15 minutes without a message from the app.

**Tools.** The agent sees two tools for the chat itself, `wait_for_message` and `send_reply`, and the tools of `TOOLS` in `packages/core/src/assistant/tools.ts`:

| Tool | Kind | Job |
|---|---|---|
| `get_open_transactions` | read | The attached transactions, cut to the released fields, and the book categories |
| `recall` | read | The saved notes of the book, oldest first |
| `remember` | change | Saves a note of at most 200 characters |
| `forget` | change | Removes a note by its id |
| `suggest_bookings` | suggest | Proposes a category and a booking text per transaction, into the review. Nothing is booked |

A new tool needs an entry in `TOOLS`, with its kind and its input schema. The test in `packages/core/test/assistant-tools.test.ts` lists all tools with their kinds, so it has to be updated as well.

**Notes.** Notes are kept in the table `meta` of the book, under the key `assistant.memory`, as one JSON list. The highest id ever given is kept under its own key, so a deleted id is not given again. A book keeps up to 50 notes of up to 200 characters. Consent, the released fields and the note switch are kept in `meta` as well.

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
- Deposits, savings accounts and interest: `packages/core/src/deposits/`. The routes are in `packages/server/src/routes/deposits.ts`.
- Bank statements (PDF): `packages/core/src/statements/`, with the parsers in `parsers/`. The routes are in `packages/server/src/routes/statements.ts`.
- Assistant: `packages/core/src/assistant/` and `packages/server/src/assistant/`, with the routes in `packages/server/src/routes/assistant*.ts`.
- Portfolio: `packages/core/src/portfolio/`. The routes are in `packages/server/src/routes/portfolio.ts`.
- Broker documents: `packages/core/src/documents/`.
- Reports: `packages/core/src/analytics/`.
- Book files, passwords and backups: `packages/core/src/books/` and `packages/core/src/db/`.
- Error codes: `packages/core/src/errors.ts` and `packages/server/src/http-errors.ts`.
- Data model: [Data model](data-model.md). HTTP routes: [HTTP API](api.md).
