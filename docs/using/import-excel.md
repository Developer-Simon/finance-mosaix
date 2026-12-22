---
title: "Importing Excel"
---

# Importing Excel

Finance mosaix can read bookings from an Excel workbook (`.xlsx`) that has the layout of a household ledger. Choose **Import** in the sidebar and then an `.xlsx` file. The import runs in four steps: **File**, **Sheets**, **Review** and **Apply**.

![The review step of the Excel import with the rows of one sheet](../images/import-review.png){: .only-light loading="lazy"}
![The review step of the Excel import with the rows of one sheet](../images/import-review-dark.png){: .only-dark loading="lazy"}

## Expected file layout

The importer looks at each sheet of the workbook and uses the sheet when it finds a ledger header:

- Within the first 20 rows, a cell in column A reads `Nr.`, `Nr`, `No.` or `No`, and column B of the same row is not empty. This is the header row.
- The header has at least four columns. The last filled cell of the header row is the cash column.

A sheet without such a header is listed as **no household ledger sheet**. A sheet with no content is listed as **empty**. Neither is imported.

Other parts of a sheet are read as follows:

- Categories: columns start at column C and run up to the cash column. The subcategory is in the header row, and the main category is in the row above it. A column with no main category is matched by its subcategory name.
- Bookings: a booking is a row below the header with an amount in a category column. Its text is taken from column B. The rows end at the first cell with `Bilanz:` or `Balance:`. Without such a cell, the import shows the note `"Bilanz:" not found, end estimated`, and the rows end at the first depot line in column B, such as `Depot / Wallet` or `Goods / Depreciation`. Without that too, they run to the last row.
- Opening balance: a row with `Anfangskapital`, `Opening balance` or `Starting capital` in column B gives the opening balance of the month. Its value is read from the cash column.
- Accounts: the account of a booking is the cell to the right of the cash column.
- Month: the month is taken from the sheet name, for example `Juni 2026` or `June 2026`. It can be set or changed in the **Sheets** step, in the format `MM.JJJJ`.
- Balances: below the `Bilanz:` row, a block that starts with `Kontostandkontrolle:` or `Account Balance Check:` lists one bank account per line. The balance of a line is the first number to the right of its name. The block ends at `Summe:` or `Total:`, or at a `Festgeld:` or `Fixed Deposit:` line. Lines after the block, such as fixed deposits, are not read.

Amounts are read as follows:

- A number is taken as it is. Text that reads as an amount is taken and marked with a note.
- A formula without a reference to another cell is kept as a formula, for example `=-145-500`.
- A formula that refers to a booking cell of another row, with a negated reference, is a counter-booking link.
- If exactly one cell of a row is a formula that refers only to other cells of the same row, the row is a split. The total is the sum of its cells, and the formula cell is the remainder. If several cells of a row qualify, their values are taken one by one, and the row gets a note that the split is not unambiguous.
- A formula that cannot be evaluated takes its saved value, and the cell gets a note.
- A formula without a saved value cannot be read. That row is not imported. Save the file once in Excel and import it again.
- A text that does not read as an amount is not imported, and the other cells of the row are still imported.

## The four steps

1. **File**: choose an `.xlsx` file or drop it on the field. Any other file type is rejected with the message that it is not an Excel file. The name of the last imported file is shown below the field.
2. **Sheets**: choose the sheets to import and check the month of each one. Hidden sheets and sheets without a month are not selected by default. The sheets are followed by three tables:
   - **Columns**: each Excel column is mapped to a category. The source shows whether the mapping was **saved** from an earlier import, matched by **same name**, or is **new**. The target can be an existing category, **Create as …**, or **Do not import**.
   - **Accounts**: each Excel account is mapped to an existing account or to a new account.
   - **Bank accounts (balance check)**: each name of a balance block is assigned to an existing bank account, to a new bank account, or to **Skip**. The assignment is saved, so a later import finds the same bank account again. This also applies to bank accounts that were renamed or merged, because their earlier names are kept.

   **Next** stays disabled until every selected sheet has a valid month, every new account has a name, and no bank account is assigned to two names.
3. **Review**: the app compares the workbook with the bookings in the book. See the next section.
4. **Apply**: the summary shows the counts **New**, **Updated**, **Deleted** and **Ignored**. **Apply** writes the changes. See [Applying the changes](#applying-the-changes).

## Comparing the rows

For each row, the importer compares three versions:

- the row in the Excel file,
- the booking in the app,
- the state of the row at the last import.

Rows are paired by their number (`Nr.`). A row whose number matches no known row, for example because the number is missing or duplicated, is paired by its text and net amount, and the review marks it **renumbered**. An app booking of the same month that has no origin from an import and is identical to an Excel row is adopted, so it is not duplicated.

The review shows the rows that changed. Identical rows are hidden, and the footer counts them. Each row has one of these statuses:

| Status | Meaning | Default action | Other actions |
|---|---|---|---|
| **NEW** | The Excel row has no booking yet. | **Add** | **Skip**, **Ignore permanently** |
| **CHANGED IN EXCEL** | Only the Excel row changed. | **Take Excel** | **Keep app** |
| **CHANGED IN APP** | Only the app booking changed. | **Keep app** | **Take Excel** |
| **CONFLICT** | Both changed. | none | **Take Excel** or **Keep app** |
| **MISSING IN EXCEL** | The booking's number is no longer in the sheet. | **Keep in app** | **Delete** |

Details of the review:

- A row that was deleted in the app before is shown as **previously deleted**, and its default action is **Skip**.
- Bookings that changed only in the app are listed in a group that is collapsed by default, with the note that the app keeps them.
- A conflict has no default. **Next** stays disabled until every conflict has an action.
- The menu **For all …** above the action column sets one action for all rows of the selected sheet, including the balances, that allow it. Rows that do not allow it are counted, and the count is shown below the table.

## Rows that are already booked from a statement

A new Excel row can be the same transaction as a booking that was imported from a bank statement (see [Bank statements (PDF)](import-statements.md)). A match needs the same account, the same month and the same net amount. Such a row has the status **CONFLICT** and offers one choice **Link to statement: {date} {text}** for each candidate, next to **New booking**.

- **Link to statement: …** links the row to that booking. The Excel values are written into the booking, as with **Take Excel**.
- **New booking** adds the row as a second booking. If the row and the statement booking are the same transaction, the money is booked twice.
- A single match is preselected. When several bookings match, nothing is preselected, the row shows **Please choose**, and **Next** stays disabled until every such row has a choice.

A row that matches an open correction from **Balances** offers **This is my correction**, which uses the correction for the Excel values, and **New booking**.

## Balances

The **Balances** table below the bookings compares the bank balances of the balance block with the balances in the book. It uses the same statuses as the bookings. A balance that was set by hand or from a statement and differs from Excel is a **CONFLICT** the first time, and it needs **Take Excel** or **Keep app**. A balance that is new offers **Add** or **Skip**.

## Applying the changes

When **Apply** is chosen, the following happens in this order:

1. The app writes a backup of the book to the backups folder of the book. The newest 10 backups of each book are kept.
2. New categories and accounts are created. The column mappings are saved, so the next import of the same columns uses them. Opening balances and the imported file are stored.
3. The bookings are changed in one step. **Undo** in the toolbar of the **Transactions** page reverts this step. Newly created categories and accounts are kept.

The **Balances** of the import are changed in the same step.

Importing the same file again changes nothing that is unchanged. Only the differences from the last import appear in the review.
