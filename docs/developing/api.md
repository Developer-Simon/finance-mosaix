---
title: "HTTP API"
---

# HTTP API

The server in `packages/server` exposes a JSON API under `/api`. The desktop app is its only client. The description of the API is generated from the code into `packages/server/openapi.json`, and the routes below are taken from that file.

## Authentication

Every path under `/api` needs the header `Authorization: Bearer <token>`. The token is set by the process that starts the server (`MOSAIX_TOKEN`, at least 32 characters). The desktop app creates a new random token each time it starts, so a token is valid for one run only. The check compares the header with `timingSafeEqual`.

Requests are also checked by host name. Only `127.0.0.1` and `localhost` are accepted, and any other host gets `403` with `forbidden_host`. A request without a valid token gets `401` with `unauthorized`.

In development the server also answers CORS preflight requests (`OPTIONS`) from the origin in `MOSAIX_DEV_ORIGIN`, and only from that origin. The allowed headers are `authorization`, `content-type` and `x-file-name`.

## Errors

An error returns a JSON body with `error` (a code) and `message`. Domain errors use the codes from `packages/core/src/errors.ts`, and their HTTP status is set in `packages/server/src/http-errors.ts`. A request that fails schema validation returns `400` with `invalid_request`.

## Routes

The table lists every route by group. The tables are generated from `packages/server/openapi.json`. Each row gives the method, the path, the operation ID and the purpose.

### System

| Method | Path | Operation | Purpose |
|---|---|---|---|
| `GET` | `/api/health` | `getHealth` | Check that the server runs and return its version |

### Books

| Method | Path | Operation | Purpose |
|---|---|---|---|
| `GET` | `/api/books` | `listBooks` | List all books in the data directory |
| `POST` | `/api/books` | `createBook` | Create a book, optionally with a password |
| `POST` | `/api/books/{id}/open` | `openBook` | Open a book; a password is needed for encrypted books |
| `POST` | `/api/books/{id}/close` | `closeBook` | Close an open book and discard its undo history |
| `PUT` | `/api/books/{id}/password` | `setBookPassword` | Set, change or remove (null) the password of an open book |

### Accounts

| Method | Path | Operation | Purpose |
|---|---|---|---|
| `GET` | `/api/books/{id}/accounts` | `listAccounts` | List all accounts of the book |
| `POST` | `/api/books/{id}/accounts` | `createAccount` | Create an account, optionally with a bank account of the same name (`bank`) or an existing unassigned bank account (`bankAccountId`) |
| `PATCH` | `/api/books/{id}/accounts/{accountId}` | `updateAccount` | Rename an account or archive it; with exactly one bank account, that bank account follows |
| `DELETE` | `/api/books/{id}/accounts/{accountId}` | `deleteAccount` | Delete an account that has no bookings; with exactly one bank account, it is deleted too, unless it has balance checks |
| `POST` | `/api/books/{id}/accounts/{accountId}/merge` | `mergeAccount` | Merge an account into another account |
| `GET` | `/api/books/{id}/transfer-category` | `getTransferCategory` | Return the remembered category for transfers between the book's own accounts, if the category still exists |
| `PUT` | `/api/books/{id}/transfer-category` | `setTransferCategory` | Remember the category for transfers between the book's own accounts. Only categories of kind `transfer` are accepted |

### Categories

| Method | Path | Operation | Purpose |
|---|---|---|---|
| `GET` | `/api/books/{id}/categories` | `listCategories` | List all categories as a tree with their subcategories |
| `POST` | `/api/books/{id}/categories` | `createCategory` | Create a category or subcategory |
| `PATCH` | `/api/books/{id}/categories/{categoryId}` | `updateCategory` | Change the name, kind or order of a category |
| `DELETE` | `/api/books/{id}/categories/{categoryId}` | `deleteCategory` | Delete a category that is no longer in use |
| `POST` | `/api/books/{id}/categories/{categoryId}/merge` | `mergeCategory` | Merge a category into another category |

### Transactions

| Method | Path | Operation | Purpose |
|---|---|---|---|
| `GET` | `/api/books/{id}/transactions` | `listTransactions` | List the bookings of a month, or the matches of a search |
| `POST` | `/api/books/{id}/transactions/batch` | `applyLedgerBatch` | Apply several booking changes atomically as one undo step |
| `POST` | `/api/books/{id}/transactions/combine-check` | `checkCombineTransactions` | Check whether bookings can be combined or separated, without writing anything |
| `POST` | `/api/books/{id}/transactions/combine` | `combineTransactions` | Combine several bookings into one as one undo step |
| `POST` | `/api/books/{id}/transactions/{transactionId}/separate` | `separateTransaction` | Separate a combined booking into its statement transactions as one undo step |
| `POST` | `/api/books/{id}/transactions/duplicate-check` | `checkDuplicateTransactions` | Compare two bookings of the same transaction and suggest the values to keep, without writing anything |
| `GET` | `/api/books/{id}/transactions/{transactionId}/duplicate-candidates` | `listDuplicateCandidates` | List bookings with the same amount and a nearby date |
| `POST` | `/api/books/{id}/transactions/merge-duplicate` | `mergeDuplicateTransactions` | Merge two bookings of the same transaction into one as one undo step |

### Undo and redo

| Method | Path | Operation | Purpose |
|---|---|---|---|
| `POST` | `/api/books/{id}/undo` | `undo` | Undo the last booking change |
| `POST` | `/api/books/{id}/redo` | `redo` | Redo the last undone change |
| `GET` | `/api/books/{id}/history` | `getHistory` | Report whether undo and redo are currently possible |

### Bank accounts and balances

| Method | Path | Operation | Purpose |
|---|---|---|---|
| `GET` | `/api/books/{id}/bank-accounts` | `listBankAccounts` | List all bank accounts of the book, including archived ones |
| `POST` | `/api/books/{id}/bank-accounts` | `createBankAccount` | Create a bank account, optionally linked to a booking account |
| `PUT` | `/api/books/{id}/bank-accounts/order` | `orderBankAccounts` | Set the order of all bank accounts; `ids` lists each bank account exactly once |
| `PATCH` | `/api/books/{id}/bank-accounts/{bankAccountId}` | `updateBankAccount` | Change or archive a bank account |
| `DELETE` | `/api/books/{id}/bank-accounts/{bankAccountId}` | `deleteBankAccount` | Delete a bank account that has no balance checks |
| `GET` | `/api/books/{id}/balances?month=YYYY-MM` | `getBalanceReport` | Balances of a month per booking account, compared with the bookings |
| `PUT` | `/api/books/{id}/balances/{month}/{bankAccountId}` | `setBalance` | Set the balance of a bank account in a month; an empty input deletes it |
| `GET` | `/api/books/{id}/balances/{month}/split` | `getSplitProposal` | Propose how the month's total is divided among the booking accounts |
| `PUT` | `/api/books/{id}/balances/{month}/split` | `applySplit` | Apply the split proposal of a month |
| `POST` | `/api/books/{id}/balances/{month}/correction` | `applyCorrection` | Close the difference of a booking account in a month with a correction on the last day of the month |
| `PUT` | `/api/books/{id}/balances/{month}/{bankAccountId}/statement` | `decideStatementBalance` | Decide an open difference to the balance of the statement: take it over, or keep the value of the app |
| `GET` | `/api/books/{id}/bank-accounts/{bankAccountId}/merge/{targetId}` | `getBankMergePreview` | Show the months in which two bank accounts have different balances. Writes nothing |
| `POST` | `/api/books/{id}/bank-accounts/{bankAccountId}/merge` | `mergeBankAccount` | Merge a bank account into another one. A backup is made first, and the undo history is cleared |

The balance routes that change data return the history state (`canUndo`, `canRedo`), so the app can update its undo buttons.

### Excel import

| Method | Path | Operation | Purpose |
|---|---|---|---|
| `POST` | `/api/books/{id}/imports` | `uploadImport` | Upload an Excel file (.xlsx, up to 25 MB), start an import session and propose columns, accounts and bank accounts |
| `POST` | `/api/books/{id}/imports/{importId}/preview` | `previewImport` | Compare the chosen sheets with the bookings and balances, without writing anything |
| `POST` | `/api/books/{id}/imports/{importId}/commit` | `commitImport` | Apply the Excel import, including balances and bank accounts, as one undo step; the session is discarded |
| `DELETE` | `/api/books/{id}/imports/{importId}` | `deleteImport` | Discard an import session without applying it |

The preview and commit bodies take `sheets`, `columns` and `accounts`, and the optional `bankAccounts`. `bankAccounts` maps the name of a balance block in a sheet to one of three targets: `{ bankAccountId }` for an existing bank account, `{ create: { name, account } }` for a new one, or `{ skip: true }`. The commit body also needs `decisions`, which gives one action per difference row (`add`, `skip`, `ignore`, `take_excel`, `keep_app`, `keep`, `delete` or `end`). A row can also get `link:<id>`, which links it to the target with that ID.

The preview and commit bodies can take `deposits`, which maps the name of a deposit in the sheet to one of these targets: `{ depositId }` for an existing deposit, `{ create: { name, terms } }` for a new one, where `terms` holds `principalCents`, `rateMilli`, `start`, `months` and `mode`, `{ skip: true }`, `{ savingsAccountId }` for a savings account, `{ depositIds }` for a split over at least two deposits, or `{ createSavings: true }` for a new savings account. The commit body can also take `depositKinds`, which maps a deposit name to `interest` or `flow` (how the change against the previous month is classified), and `depositAssignments`, which maps the key of a row in the deposit diff to the deposit that the difference belongs to.

### Reports

| Method | Path | Operation | Purpose |
|---|---|---|---|
| `GET` | `/api/books/{id}/reports/months` | `getDataMonths` | List all months that contain bookings |
| `GET` | `/api/books/{id}/reports/overview` | `getOverviewReport` | Totals, comparison with the previous month, twelve-month trend and expense split of a month |
| `GET` | `/api/books/{id}/reports/trend` | `getTrendReport` | Totals, savings rate and cumulative savings per month of a range, optionally filtered by account or category |
| `GET` | `/api/books/{id}/reports/flow` | `getCashFlowReport` | Cash flow of a range: sources, expense groups, investments and remainder |
| `GET` | `/api/books/{id}/reports/wealth` | `getWealthReport` | Accounts, savings accounts and deposits per month of a range, and the breakdown of the change |

### Excel export

| Method | Path | Operation | Purpose |
|---|---|---|---|
| `GET` | `/api/books/{id}/exports/years` | `listExportYears` | List the years for which an Excel file can be offered |
| `GET` | `/api/books/{id}/exports/{year}/summary` | `previewExport` | Preview the Excel file of a year: sheets, bookings and notes, without a file |
| `GET` | `/api/books/{id}/exports/{year}/preview` | `exportPreview` | Excerpt of the Excel file of a year: columns and first rows of each sheet, without a file |
| `GET` | `/api/books/{id}/exports/{year}/file` | `downloadExport` | Download the workbook of a year as .xlsx |

### Statement imports

The import of bank statements (PDF) runs in a session, as the Excel import does. The steps are: start the session, upload the PDFs, read the accounts, preview, commit. The session is kept in memory, so an open session is lost when the server stops.

| Method | Path | Operation | Purpose |
|---|---|---|---|
| `POST` | `/api/books/{id}/statement-imports` | `startStatementImport` | Start a statement session; an older open session of the book is discarded |
| `POST` | `/api/books/{id}/statement-imports/{importId}/files` | `uploadStatementFile` | Check one PDF, a statement, a deposit confirmation or a broker document (up to 20 MB), and add it to the session if it can be read; the answer carries the reason when it is rejected |
| `DELETE` | `/api/books/{id}/statement-imports/{importId}/files/{index}` | `deleteStatementFile` | Remove an accepted file from the session; the index counts accepted files only |
| `GET` | `/api/books/{id}/statement-imports/{importId}/accounts` | `getStatementAccounts` | Suggest a bank account and a booking account for each IBAN of the accepted files; each suggestion carries the `kind` (`null` when the document does not show it) and `accountByKind`, the booking account per kind |
| `POST` | `/api/books/{id}/statement-imports/{importId}/drafts/{sha256}/accept` | `acceptStatementDraft` | Accept a statement whose balances do not add up, with corrected opening and closing balances per IBAN; the answer is the accepted file |
| `POST` | `/api/books/{id}/statement-imports/{importId}/preview` | `previewStatementImport` | Compare the statements with the bookings and balances, without writing anything |
| `POST` | `/api/books/{id}/statement-imports/{importId}/group` | `checkStatementGroup` | Check whether statement rows can be combined into one booking, and name matching bookings, without writing anything |
| `GET` | `/api/books/{id}/statement-imports/{importId}/confirmations` | `listStatementConfirmations` | List, for each deposit confirmation of the session, the proposal and the deposits that can be the target. Writes nothing |
| `POST` | `/api/books/{id}/statement-imports/{importId}/confirmations/check` | `checkStatementConfirmations` | Check the decisions on the deposit confirmations and calculate the splits. Writes nothing |
| `DELETE` | `/api/books/{id}/statement-imports/{importId}/confirmations/{sha256}` | `deleteStatementConfirmation` | Remove a deposit confirmation from the session. The ID is the SHA-256 of the file |
| `GET` | `/api/books/{id}/statement-imports/{importId}/documents/accounts` | `getStatementDocumentAccounts` | Suggest depots and bank accounts for the broker documents of the session. Writes nothing |
| `POST` | `/api/books/{id}/statement-imports/{importId}/documents/plan` | `planStatementDocuments` | Compare the broker documents with the book and the statements. Writes nothing |
| `DELETE` | `/api/books/{id}/statement-imports/{importId}/documents/{sha256}` | `deleteStatementDocument` | Remove a broker document from the session |
| `POST` | `/api/books/{id}/statement-imports/{importId}/commit` | `commitStatementImport` | Apply statements, deposit confirmations and broker documents as one undo step; the session is discarded |
| `DELETE` | `/api/books/{id}/statement-imports/{importId}` | `deleteStatementImport` | Discard a session without applying it |

When the balances of a statement do not add up, the upload answers with `accepted: false`, `balance_mismatch` and a `draft` that carries the read balances per account (`draft` is `null` otherwise). The draft stays in the session until `acceptStatementDraft` takes it with corrected `balances` for every IBAN of the draft.

The preview body takes `accounts`, one choice per IBAN. A new bank account needs a `kind`; without one, the preview answers with `409`. The commit body takes `accounts` and `decisions`, which gives one decision per statement row. A row decision can link the line to an existing booking, mark it as new or skip it, and can set the partner, the text or the category.

A deposit confirmation is a PDF from a deposit bank. It is not a statement, so it has no balances to check. The commit body takes `confirmations`, one decision per confirmation, keyed by the SHA-256 of the file. A decision is `{ as: "skip" }`, `{ as: "new", name, mode }` to create a deposit, `{ as: "part", depositId, name, mode }` to take a part of an existing deposit, or `{ as: "fill", depositId, mode, overwrite }` to fill an existing deposit. `name` takes up to 60 characters, and `mode` is `end`, `compound` or `payout`. Without `overwrite`, a fill is refused when the contract data of the deposit differ from the confirmation. The commit body can also take `groups`, which combine statement rows into one booking, each with its `keys`, a `text` and a `booking`.

### Savings and deposits

Fixed-term deposits, savings accounts and the interest of savings accounts. The tag in `openapi.json` is `deposits`.

| Method | Path | Operation | Purpose |
|---|---|---|---|
| `GET` | `/api/books/{id}/deposits` | `getDepositReport` | Return the report of a month: savings accounts, deposits, stands and interest |
| `POST` | `/api/books/{id}/deposits` | `createDeposit` | Create a deposit with its contract data |
| `GET` | `/api/books/{id}/deposits/due` | `getDueDeposits` | Count the deposits that are due and have no repayment |
| `GET` | `/api/books/{id}/deposits/candidates` | `searchDepositBookings` | Search bookings that are not linked yet, by text, note or amount. Corrections are left out |
| `GET` | `/api/books/{id}/deposits/{depositId}` | `getDeposit` | Return a deposit with its stand, bookings and suggestions for a month |
| `PUT` | `/api/books/{id}/deposits/{depositId}` | `updateDeposit` | Change the name, the contract data or the closing date of a deposit |
| `DELETE` | `/api/books/{id}/deposits/{depositId}` | `deleteDeposit` | Delete a deposit with its stands and links. The bookings stay |
| `PUT` | `/api/books/{id}/deposits/{depositId}/stands/{month}` | `setDepositStand` | Set the stand of a deposit in a month. An empty amount removes the stand |
| `PUT` | `/api/books/{id}/deposits/{depositId}/links/{transactionId}` | `linkDepositBooking` | Link a booking to a deposit |
| `DELETE` | `/api/books/{id}/deposits/{depositId}/links/{transactionId}` | `unlinkDepositBooking` | Remove the link between a booking and a deposit. The booking stays |
| `POST` | `/api/books/{id}/deposits/{depositId}/virtual-opening` | `bookVirtualDepositOpening` | Book a deposit that never arrives on an account: income and deposit, linked to the deposit |
| `POST` | `/api/books/{id}/deposits/{depositId}/to-savings` | `convertDepositToSavings` | Convert a deposit without term into a savings account. The ID is the one of the bank account |
| `POST` | `/api/books/{id}/deposits/{depositId}/split/preview` | `previewDepositSplit` | Show how a deposit could be split: stands, differences and suggestions per booking. Writes nothing |
| `POST` | `/api/books/{id}/deposits/{depositId}/split` | `splitDeposit` | Split a deposit into several deposits, optionally with the remainder. One undo step |
| `PUT` | `/api/books/{id}/deposits/bookings/{transactionId}/shares` | `shareDepositBooking` | Divide a booking among several deposits. An empty list removes all shares |
| `POST` | `/api/books/{id}/savings/{bankAccountId}/to-deposit` | `convertSavingsToDeposit` | Convert a savings account without statements into a deposit without term |
| `GET` | `/api/books/{id}/savings/{bankAccountId}` | `getSavingsDetail` | Return a savings account with its stand and interest from January to the month |
| `GET` | `/api/books/{id}/savings/{bankAccountId}/candidates` | `listInterestCandidates` | Search bookings that can be assigned as interest of the account |
| `GET` | `/api/books/{id}/transactions/{transactionId}/interest` | `getInterestChoice` | Return the accounts whose interest a booking can be, and the choice that is set |
| `PUT` | `/api/books/{id}/transactions/{transactionId}/interest` | `setInterestMark` | Assign a booking as interest of an account, exclude it, or restore the automatic choice |

### Portfolio

Securities, depots, trades and prices. Every change is one undo step.

| Method | Path | Operation | Purpose |
|---|---|---|---|
| `GET` | `/api/books/{id}/portfolio` | `getPortfolioReport` | Return the report: all months up to the current month and the positions of the chosen month |
| `GET` | `/api/books/{id}/portfolio/missing` | `getMissingPrices` | Count the positions that have no price in the current month |
| `GET` | `/api/books/{id}/portfolio/options` | `getPortfolioOptions` | Return the securities and depots for the forms |
| `GET` | `/api/books/{id}/portfolio/securities/{securityId}` | `getSecurity` | Return a security with its stand, trades, prices and dividends for a month |
| `PUT` | `/api/books/{id}/portfolio/securities/{securityId}` | `updateSecurity` | Change name, ISIN and symbol |
| `DELETE` | `/api/books/{id}/portfolio/securities/{securityId}` | `deleteSecurity` | Delete a security with its trades and prices. The bookings stay |
| `POST` | `/api/books/{id}/portfolio/securities/{securityId}/merge` | `mergeSecurity` | Merge a security into another one |
| `PUT` | `/api/books/{id}/portfolio/securities/{securityId}/invest` | `fillInvest` | Enter the invested amount of opening holdings |
| `PUT` | `/api/books/{id}/portfolio/securities/{securityId}/prices/{month}` | `setSecurityPrice` | Set the price of a month. An empty amount removes it |
| `POST` | `/api/books/{id}/portfolio/trades` | `createTrade` | Create a trade, optionally with a new security and a new depot |
| `PUT` | `/api/books/{id}/portfolio/trades/{tradeId}` | `updateTrade` | Change a trade. Security, kind, source and link stay |
| `DELETE` | `/api/books/{id}/portfolio/trades/{tradeId}` | `deleteTrade` | Delete a trade. The booking stays |
| `GET` | `/api/books/{id}/portfolio/trades/{tradeId}/candidates` | `searchTradeBookings` | Suggest or search bookings for a trade |
| `PUT` | `/api/books/{id}/portfolio/trades/{tradeId}/link` | `linkTrade` | Link or unlink a booking; with `align`, take over amount and date |
| `POST` | `/api/books/{id}/portfolio/depots` | `createDepot` | Create an empty depot |
| `PUT` | `/api/books/{id}/portfolio/depots/{depotId}` | `updateDepot` | Change name, cash account or archive state |
| `DELETE` | `/api/books/{id}/portfolio/depots/{depotId}` | `deleteDepot` | Delete a depot that no trade uses |
| `POST` | `/api/books/{id}/imports/{importId}/portfolio` | `previewImportPortfolio` | Compare the portfolio blocks of an Excel import, without writing anything |

### Assistant

The routes of the assistant, see [Assistant]({{ '/using/assistant.html' | relative_url }}). The first two are not bound to a book.

| Method | Path | Operation | Purpose |
|---|---|---|---|
| `GET` | `/api/assistant` | `getAssistant` | Return the state of the assistant: available, switched on and connection |
| `PUT` | `/api/assistant` | `setAssistantEnabled` | Switch the assistant on or off, and set the model and keeping the cache warm |
| `GET` | `/api/books/{id}/assistant` | `getAssistantView` | Return the conversation of the assistant for a book; with `after`, the answer waits for a change |
| `POST` | `/api/books/{id}/assistant/messages` | `sendAssistantMessage` | Send a message to the assistant, optionally with the chosen rows of the statement |
| `POST` | `/api/books/{id}/assistant/clear` | `clearAssistantChat` | Clear the history of the assistant. With `disconnect`, the agent is disconnected as well |
| `POST` | `/api/books/{id}/assistant/cancel` | `cancelAssistantMessage` | Cancel the running message |
| `POST` | `/api/books/{id}/assistant/messages/{messageId}/discard` | `discardAssistantSuggestions` | Restore the rows as they were before this message, unless later messages changed them again |
| `PUT` | `/api/books/{id}/assistant/scope` | `setAssistantScope` | Save the released fields of the assistant, per transaction field |
| `DELETE` | `/api/books/{id}/assistant/memory/{noteId}` | `forgetAssistantNote` | Remove a remembered note. The history stays unchanged |
| `POST` | `/api/books/{id}/assistant/sample` | `getAssistantSample` | Show what would be sent with these releases from the attachment. Changes nothing |
| `POST` | `/api/books/{id}/assistant/balance-preview` | `previewAssistantBalance` | Show what a balance difference would send to the assistant with this text. Writes no log entry |
| `PUT` | `/api/books/{id}/assistant/obscure` | `setAssistantObscure` | Save whether amounts are obscured for the assistant |

### Suggestion rules

| Method | Path | Operation | Purpose |
|---|---|---|---|
| `GET` | `/api/books/{id}/suggestion-rules` | `listSuggestionRules` | List the fixed rules, the learned entries and the switched-off counterparties |
| `POST` | `/api/books/{id}/suggestion-rules` | `createSuggestionRule` | Create a fixed rule. It needs a search word and a text or a category |
| `PUT` | `/api/books/{id}/suggestion-rules/{ruleId}` | `updateSuggestionRule` | Change a fixed rule |
| `DELETE` | `/api/books/{id}/suggestion-rules/{ruleId}` | `deleteSuggestionRule` | Delete a fixed rule. A switched-off counterparty is active again afterwards |
| `POST` | `/api/books/{id}/suggestion-rules/disabled` | `disableSuggestions` | Switch off the suggestions for a counterparty. A second call returns the same entry |

## Uploads

Excel files are sent as the raw request body with the content type `application/octet-stream`, and the file name goes into the `x-file-name` header. Only `.xlsx` files up to 25 MB are accepted. Statement PDFs use the same format: raw body, `application/octet-stream`, `x-file-name`, up to 20 MB.

## Updating the route table

After a change to a route or a schema, regenerate `packages/server/openapi.json` with:

```sh
npm run openapi -w @mosaix/server
```

Then regenerate the tables in this page from the new file. Do not edit the tables by hand.
