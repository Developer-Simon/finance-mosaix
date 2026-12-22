---
title: "Data model"
---

# Data model

A book is one SQLite database in the file `books/<book id>.mosaix` inside the data directory. The schema is defined in `packages/core/src/db/schema/` as eight SQL migrations, and the diagram below shows their tables without the timestamp columns.

## Tables

{% raw %}
```mermaid
erDiagram
  ACCOUNTS ||--o{ TRANSACTIONS : has
  TRANSACTIONS ||--|{ TRANSACTION_LINES : has
  CATEGORIES |o--o{ TRANSACTION_LINES : classifies
  CATEGORIES |o--o{ CATEGORIES : parent
  TRANSACTION_LINES |o--o{ TRANSACTION_LINES : "linked to"
  ACCOUNTS ||--o{ OPENING_TOTALS : "receives jumps"
  ACCOUNTS ||--o{ OPENING_SPLIT : has
  ACCOUNTS ||--o{ ACCOUNT_ALIASES : "named in Excel as"
  ACCOUNTS |o--o{ BANK_ACCOUNTS : "booked to"
  BANK_ACCOUNTS ||--o{ BANK_ACCOUNT_ALIASES : "named in Excel as"
  BANK_ACCOUNTS ||--o{ BALANCE_CHECKS : has
  BANK_ACCOUNTS ||--o{ STATEMENTS : "has"
  STATEMENTS ||--|{ STATEMENT_SOURCES : has
  BANK_ACCOUNTS ||--o{ STATEMENT_SOURCES : "lines of"
  TRANSACTIONS |o--o{ STATEMENT_SOURCES : "booked from"
  TRANSACTION_LINES |o--o{ STATEMENT_SOURCES : "line of"
  STATEMENT_SOURCES |o--o| STATEMENT_SOURCES : "transfer partner"
  IMPORT_FILES |o--o{ STATEMENTS : "read from"
  TRANSACTIONS ||--o| IMPORT_SOURCES : "imported from"
  CATEGORIES ||--o{ CATEGORY_MAPPINGS : "mapped by"
  CATEGORIES |o--o{ SUGGESTION_RULES : "suggested by"
  ACCOUNTS {
    integer id PK
    text name "unique, case insensitive"
    integer archived "0 or 1"
  }
  CATEGORIES {
    integer id PK
    integer parent_id FK "NULL for main categories"
    text name
    text kind "income, expense, saving or transfer"
    integer sort_order
  }
  TRANSACTIONS {
    integer id PK
    text date "YYYY-MM-DD"
    integer date_is_estimated "0 or 1"
    integer account_id FK
    text text
    text note
    integer total_cents "optional total of a split booking"
    integer is_correction "0 or 1, booking of an open balance correction"
  }
  TRANSACTION_LINES {
    integer id PK
    integer transaction_id FK
    integer position
    integer category_id FK
    integer amount_cents
    text expression "the formula as typed, if any"
    integer linked_line_id FK
  }
  BANK_ACCOUNTS {
    integer id PK
    text name "unique, case insensitive"
    text iban "unique, optional"
    text institution
    text kind "giro, savings or broker_cash"
    integer account_id FK "booking account, optional"
    integer sort_order
    integer archived "0 or 1"
  }
  ACCOUNT_ALIASES {
    text source_name PK "former or merged name, case insensitive"
    integer account_id FK
  }
  BANK_ACCOUNT_ALIASES {
    text source_name PK "name in the Excel file, case insensitive"
    integer bank_account_id FK
  }
  BALANCE_CHECKS {
    integer bank_account_id PK, FK
    text month PK "YYYY-MM"
    integer amount_cents "NULL until a balance is entered"
    text expression "the formula as typed, if any"
    text source "manual, excel or statement"
    integer excel_cents "value last taken from an Excel import"
    text excel_expression
    integer statement_cents "closing balance read from a statement"
    integer statement_decided_cents "statement value the user has taken over"
  }
  STATEMENTS {
    integer id PK
    integer bank_account_id FK
    text period_from "YYYY-MM-DD"
    text period_to "YYYY-MM-DD"
    integer opening_cents
    integer closing_cents
    integer file_id FK "stored PDF, NULL once removed"
    text imported_at
  }
  STATEMENT_SOURCES {
    integer id PK
    integer statement_id FK
    integer bank_account_id FK
    integer position
    text booking_date "YYYY-MM-DD"
    text value_date "YYYY-MM-DD"
    integer amount_cents
    text counterparty
    text counterparty_iban
    text operation
    text purpose
    text raw_text
    text fingerprint "date, cents and raw text"
    integer occurrence "counts identical lines"
    integer transaction_id FK
    integer line_id FK "transaction line, set for combined bookings only"
    integer skipped "0 or 1"
    integer transfer_source_id FK
  }
  OPENING_TOTALS {
    text month PK "YYYY-MM"
    integer amount_cents "sum of the bank balances of the month"
    integer account_id FK "account that receives the jump"
  }
  OPENING_SPLIT {
    integer account_id PK, FK
    text month "YYYY-MM, first month with a split"
    integer amount_cents
  }
  IMPORT_SOURCES {
    integer transaction_id PK, FK
    text file_name
    text sheet_name
    text month
    integer excel_nr
    text last_imported
    text imported_at
  }
  CATEGORY_MAPPINGS {
    text source_label PK
    integer category_id FK
  }
  IMPORT_FILES {
    integer id PK
    text file_name
    text sha256
    text imported_at
    blob content
  }
  IMPORT_TOMBSTONES {
    text month PK
    integer excel_nr PK
    text last_imported
    text deleted_at
  }
  SUGGESTION_RULES {
    integer id PK
    text kind "exact, contains or off"
    text pattern
    text normalized "comparison key, unique per kind"
    text text "suggested booking text, optional"
    integer category_id FK "suggested category, optional"
  }
  META {
    text key PK
    text value
  }
```
{% endraw %}

`META` holds the key `schema_version`. `IMPORT_FILES` and `IMPORT_TOMBSTONES` have no foreign keys. `IMPORT_FILES` keeps each imported Excel file with its hash, and `IMPORT_TOMBSTONES` records an Excel row that an import removed or ignored, so that a later import can tell it apart.

## Relationships

- An account has many transactions. Deleting an account that still has transactions is refused (`ON DELETE RESTRICT`).
- A transaction has one or more lines. Deleting a transaction deletes its lines (`ON DELETE CASCADE`).
- A line can belong to a category. A category that a line uses cannot be deleted (`ON DELETE RESTRICT`).
- A category can have a parent category. The app allows two levels, a main category and its subcategories. The unique indexes keep names unique within each level.
- A line can link to another line through `linked_line_id`, which is used for counter bookings. Deleting the other line clears the link (`ON DELETE SET NULL`).
- A bank account can point to one booking account. Deleting that account is refused while a bank account, an opening total or an opening split still refers to it (`ON DELETE RESTRICT`).
- A bank account has at most one balance check per month. The primary key is `(bank_account_id, month)`. A bank account with balance checks cannot be deleted (`ON DELETE RESTRICT`).
- A statement belongs to one bank account. Its period is unique per bank account, so the same period cannot be imported twice. Deleting the bank account is refused while a statement exists (`ON DELETE RESTRICT`).
- A statement has one or more source lines. Deleting the statement deletes its lines (`ON DELETE CASCADE`).
- A statement source points to the transaction it was booked as. A transaction can have several statement sources, because combined bookings collect the transactions of several statement lines. Deleting the transaction clears the link (`ON DELETE SET NULL`).
- In a combined booking, each statement source also points to the transaction line that contains it (`line_id`). In all other cases `line_id` is `NULL`. Deleting the line clears the link (`ON DELETE SET NULL`).
- A statement source can name the other half of a transfer (`transfer_source_id`), so that both sides of a transfer between two of the user's accounts point at each other. Deleting the partner clears the link.
- A bank account alias maps a sheet name from an Excel file to a bank account. Deleting the bank account deletes its aliases (`ON DELETE CASCADE`).
- An account alias maps a former name of an account, or the name of an account that was merged into another one, to the account. Renaming an account keeps the old name as an alias, so an older Excel file still finds the account. Deleting the account deletes its aliases (`ON DELETE CASCADE`).
- An opening total has one row per month. Its `account_id` is the account that absorbs the difference between the stored total and the computed start (see below).
- An opening split stores the start amount per account for the month in which the first balance is split across several accounts.
- An import source describes one imported transaction. Its `(month, excel_nr)` pair is unique, so one Excel row maps to at most one transaction.
- A category mapping connects a label from an Excel file to a category.
- A suggestion rule has a `kind`: `exact` and `contains` match a search word, and `off` switches the suggestions for a counterparty off. Each kind has at most one rule per `normalized` key (`UNIQUE (kind, normalized)`). Deleting the category of a rule clears its `category_id` (`ON DELETE SET NULL`).

## Bank accounts and balances

A bank account (`bank_accounts`) is an account at a bank or broker as printed on a statement. It is separate from a booking account (`accounts`), which groups bookings in the app. A bank account can point to one booking account, and several bank accounts can feed the same booking account. Bank accounts are created by the user or by an Excel import, which maps each balance block of a sheet to a bank account by name.

### Accounts with one bank account

A booking account with exactly one bank account is shown and handled as one account (a pair). The functions in `packages/core/src/balances/accountPairs.ts` keep both sides in step, each in one transaction. The rules are:

| Operation | Pair (one bank account) | Several bank accounts | No bank account |
|---|---|---|---|
| Create with `bank` | Creates the account and a bank account with the same name | - | - |
| Create with `bankAccountId` | Assigns an unassigned bank account and keeps its name; refused if it already belongs to an account | - | - |
| Rename | Renames the bank account too | Only the account is renamed | Only the account is renamed |
| Archive | Archives the bank account too | Archives all bank accounts | Only the account is archived |
| Restore | Restores the bank account too | Bank accounts stay as they are | Only the account is restored |
| Delete | Deletes the bank account first, then the account; refused while the bank account has balance checks | Refused (`AccountInUseError`) | Deletes the account |

The order of the bank accounts (`sort_order`) is set for all bank accounts at once, and each bank account appears exactly once in the list.

`balance_checks` hold the balance that a bank reported for a month. `amount_cents` is NULL until a value is entered. `excel_cents` keeps the value that the last Excel import took from the file, so that a later import can tell three values apart: the value in the file, the value in the app and the value of the last import. A month is complete when every expected bank account has a balance. The difference of the month is the sum of the bank balances minus the booked end balance, and it is only computed for a complete month that has been split across the booking accounts.

### How the booked balances are chained

The booked balance of each booking account is computed in `packages/core/src/balances/chain.ts`. The calculation walks the months from the first month with data and carries each account's balance forward:

1. Every booking account starts with zero, or with its value from `opening_split` in the split month.
2. For each month with an `opening_totals` row, the jump is the stored total, plus the open corrections dated before that month, minus the sum of all starts. The jump is added to the start of the account in `opening_totals.account_id`. The first anchor is a baseline and is not reported as a jump; a later jump is reported as a difference.
3. The end of a month is its start plus the bookings of the month for each account. The next month starts from that end.

Open corrections are bookings with `is_correction = 1` that did not come from an Excel import. A correction is posted on the last day of its month. Corrections that an Excel import has already stored are not counted.

## Statement imports

Bank statements as PDF are read into `statements`, one row per account and period, with its opening and closing balance. `statement_sources` keeps each printed line with its raw text. The raw text is stored so that a line can be found again later; the fingerprint is built from the booking date, the amount in cents and the raw text, with the letter case and spaces normalized. When one statement contains the same line twice, `occurrence` numbers the copies, so `(bank_account_id, fingerprint, occurrence)` is unique. A line that is already in the book is therefore recognized on the next import and is not written twice, even when the PDF was imported in a different order.

An import runs in three steps. The session lives in memory on the server and nothing is written until the last step:

1. **Lesen.** Each uploaded PDF is read by `readStatement` in `packages/core/src/statements/read.ts`. The reader checks the file header, extracts the text layer with pdf.js, groups the text into lines and looks for a parser in `PARSERS`. A parser turns the lines into accounts with their lines. Then `readStatement` checks for every account that the opening balance plus the sum of the lines equals the closing balance. A file that fails a check is rejected with one reason (`not_pdf`, `damaged`, `encrypted`, `no_text`, `unsupported`, `truncated`, `balance_mismatch` or `unreadable_line`), a page and a line number. The rejection never contains the content. A file whose bytes are already accepted in the session is not added a second time.
2. **Plan.** `planStatements` in `plan.ts` compares the accepted files with the book without writing anything. It proposes a bank account and a booking account for each IBAN, marks each line as new, already imported or a possible match of an existing booking (`match.ts`), finds the two sides of a transfer between the user's own accounts, and reports gaps between the statement and the booked balances per month.
3. **Übernahme.** `commitStatements` in `commit.ts` writes the statements, the lines and the balance checks as one undo step, backs up the book first and then discards the session. Its `groups` are the combined rows of the review; each group is written as one booking with its lines. Rows the user has linked to an existing booking keep that booking, and rows marked as skipped stay in `statement_sources` with `skipped = 1`. When the open rows of an account and month cover the lines of one split booking exactly (a sell and a buy entered in one Excel row), the preview preselects them as skipped and names that booking.

## Amounts

Amounts are stored as whole cents in `INTEGER` columns (`amount_cents`, `total_cents`, `balance_checks.amount_cents`, `balance_checks.excel_cents`, `balance_checks.statement_cents`, `balance_checks.statement_decided_cents`, `opening_totals.amount_cents`, `opening_split.amount_cents`, `statements.opening_cents`, `statements.closing_cents` and `statement_sources.amount_cents`). Signed values are stored as they are, with no separate sign column.

When a user types an amount, the parser in `packages/core/src/money/` reads the input as an exact fraction (`Fraction`, with `BigInt` numerator and denominator), so that a formula such as `100/3` is evaluated without rounding errors along the way. Only the final result is rounded to cents, half away from zero. The formula as typed is kept in `expression`, so that the line can show it again. Amounts above `MAX_ABS_CENTS` (100 000 000 000 cents, one billion euros) are rejected.

## Migrations

The migrations are listed in order in `packages/core/src/db/migrations.ts`:

| Version | File | Change |
|---|---|---|
| 1 | `001-init.ts` | Base schema: accounts, categories, transactions, lines, opening balances, import sources and category mappings |
| 2 | `002-split-total.ts` | Adds `total_cents` to transactions. Books from version 1 also get the default accounts and categories |
| 3 | `003-import.ts` | Adds stored Excel files and import tombstones |
| 4 | `004-balances.ts` | Replaces `opening_balances` with `opening_totals` and `opening_split`, adds bank accounts, aliases and balance checks, and `transactions.is_correction`. The old rows are copied: the sum per month goes to `opening_totals`, and when the first month has several accounts, its amounts go to `opening_split` |
| 5 | `005-statements.ts` | Adds `statements` and `statement_sources`. `balance_checks` is rebuilt to allow the source `statement` and to take the columns `statement_cents` and `statement_decided_cents`; the existing rows are copied |
| 6 | `006-account-aliases.ts` | Adds `account_aliases`, which maps former and merged account names to an account |
| 7 | `007-suggestion-rules.ts` | Adds `suggestion_rules`: the fixed rules for suggestions (`exact` and `contains`) and the counterparties whose suggestions are switched off (`off`) |
| 8 | `008-combined-sources.ts` | Adds `line_id` to `statement_sources`, which points to the transaction line of a statement line. The index on `transaction_id` is no longer unique, because a booking can have several statement lines |

`migrate` applies every migration above the version stored in `meta.schema_version`. Each migration runs in its own SQL transaction, and the version is written in the same transaction. A book whose version is higher than the app knows is refused with `BookTooNewError`, so an older app never writes to a newer file. When an existing book needs a migration, the registry first copies the file into the book's backup directory.

## Encryption

Books are encrypted with SQLCipher through `better-sqlite3-multiple-ciphers`. The database is opened with `cipher='sqlcipher'`, `legacy=4` and the password as the key. A book without a password is a plain SQLite file. The file is detected as encrypted when its first 16 bytes are not the SQLite header.

Passwords have at least 8 characters. Setting, changing or removing a password first writes a backup of the file, then re-keys the database (`PRAGMA rekey`). Opening an encrypted book without a password fails with `PasswordRequiredError` (HTTP 423). A wrong password fails with `WrongPasswordError` (HTTP 401). A password shorter than 8 characters is refused with `InvalidPasswordError` (HTTP 400).

Every book is opened with foreign keys switched on and with `journal_mode = DELETE`, so that a book is a single file.
