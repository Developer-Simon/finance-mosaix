---
title: "Data model"
---

# Data model

A book is one SQLite database in the file `books/<book id>.mosaix` inside the data directory. The schema is defined in `packages/core/src/db/schema/` as three SQL migrations, and the diagram below shows their tables without the timestamp columns.

## Tables

{% raw %}
```mermaid
erDiagram
  ACCOUNTS ||--o{ TRANSACTIONS : has
  TRANSACTIONS ||--|{ TRANSACTION_LINES : has
  CATEGORIES |o--o{ TRANSACTION_LINES : classifies
  CATEGORIES |o--o{ CATEGORIES : parent
  TRANSACTION_LINES |o--o{ TRANSACTION_LINES : "linked to"
  ACCOUNTS ||--o{ OPENING_BALANCES : has
  TRANSACTIONS ||--o| IMPORT_SOURCES : "imported from"
  CATEGORIES ||--o{ CATEGORY_MAPPINGS : "mapped by"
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
  OPENING_BALANCES {
    integer account_id PK, FK
    text month PK "YYYY-MM"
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
- Opening balances belong to one account and one month. The primary key is `(account_id, month)`.
- An import source describes one imported transaction. Its `(month, excel_nr)` pair is unique, so one Excel row maps to at most one transaction.
- A category mapping connects a label from an Excel file to a category.

## Amounts

Amounts are stored as whole cents in `INTEGER` columns (`amount_cents`, `total_cents`, and the opening balances). Signed values are stored as they are, with no separate sign column.

When a user types an amount, the parser in `packages/core/src/money/` reads the input as an exact fraction (`Fraction`, with `BigInt` numerator and denominator), so that a formula such as `100/3` is evaluated without rounding errors along the way. Only the final result is rounded to cents, half away from zero. The formula as typed is kept in `expression`, so that the line can show it again. Amounts above `MAX_ABS_CENTS` (100 000 000 000 cents, one billion euros) are rejected.

## Migrations

The migrations are listed in order in `packages/core/src/db/migrations.ts`:

| Version | File | Change |
|---|---|---|
| 1 | `001-init.ts` | Base schema: accounts, categories, transactions, lines, opening balances, import sources and category mappings |
| 2 | `002-split-total.ts` | Adds `total_cents` to transactions. Books from version 1 also get the default accounts and categories |
| 3 | `003-import.ts` | Adds stored Excel files and import tombstones |

`migrate` applies every migration above the version stored in `meta.schema_version`. Each migration runs in its own SQL transaction, and the version is written in the same transaction. A book whose version is higher than the app knows is refused with `BookTooNewError`, so an older app never writes to a newer file. When an existing book needs a migration, the registry first copies the file into the book's backup directory.

## Encryption

Books are encrypted with SQLCipher through `better-sqlite3-multiple-ciphers`. The database is opened with `cipher='sqlcipher'`, `legacy=4` and the password as the key. A book without a password is a plain SQLite file. The file is detected as encrypted when its first 16 bytes are not the SQLite header.

Passwords have at least 8 characters. Setting, changing or removing a password first writes a backup of the file, then re-keys the database (`PRAGMA rekey`). Opening an encrypted book without a password fails with `PasswordRequiredError` (HTTP 423). A wrong password fails with `WrongPasswordError` (HTTP 401). A password shorter than 8 characters is refused with `InvalidPasswordError` (HTTP 400).

Every book is opened with foreign keys switched on and with `journal_mode = DELETE`, so that a book is a single file.
