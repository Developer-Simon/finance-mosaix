---
title: "Importing Excel"
---

# Importing Excel

Finance mosaix can read bookings from an Excel workbook (`.xlsx`) that has the layout of a household ledger. Choose **Import** in the sidebar and then an `.xlsx` file. The import runs in four steps: **File**, **Sheets**, **Review** and **Apply**. A workbook with a portfolio block adds the step **Portfolio** before **Apply**.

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
- Balances: below the `Bilanz:` row, a block that starts with `Kontostandkontrolle:` or `Account Balance Check:` lists one bank account per line. The balance of a line is the first number to the right of its name. The block ends at `Summe:` or `Total:`, or at a `Festgeld:` or `Fixed Deposit:` line.
- Portfolio: a block that starts with `Depot / Wallet` or `Portfolio / Wallet`, as described under [Portfolio](#portfolio).
- Deposits: a block that starts with `Festgeld:`, `Fixed Deposit:` or `Sparen:` lists the fixed-term deposits. The word `Sparen:` counts only with its colon. The mark stands alone in its line, so no number or formula is to its right. The name and the balance are read, also from the table of an export. The block ends at `Summe:` or `Total:`. If a name occurs twice in the block, only the first one counts.

Amounts are read as follows:

- A number is taken as it is. Text that reads as an amount is taken and marked with a note.
- A formula without a reference to another cell is kept as a formula, for example `=-145-500`.
- A formula that refers to a booking cell of another row, with a negated reference, is a counter-booking link.
- If exactly one cell of a row is a formula that refers only to other cells of the same row, the row is a split. The total is the sum of its cells, and the formula cell is the remainder. If several cells of a row qualify, their values are taken one by one, and the row gets a note that the split is not unambiguous.
- A formula that cannot be evaluated takes its saved value, and the cell gets a note.
- A formula without a saved value cannot be read. That row is not imported. Save the file once in Excel and import it again.
- A text that does not read as an amount is not imported, and the other cells of the row are still imported.

## The steps

1. **File**: choose an `.xlsx` file or drop it on the field. Any other file type is rejected with the message that it is not an Excel file. The name of the last imported file is shown below the field.
2. **Sheets**: choose the sheets to import and check the month of each one. Hidden sheets and sheets without a month are not selected by default. The sheets are followed by four tables:
   - **Columns**: each Excel column is mapped to a category. The source shows whether the mapping was **saved** from an earlier import, matched by **same name**, or is **new**. The target can be an existing category, **Create as …**, or **Do not import**.
   - **Accounts**: each Excel account is mapped to an existing account or to a new account.
   - **Bank accounts (balance check)**: each name of a balance block is assigned to an existing bank account, to a new bank account, or to **Skip**. The assignment is saved, so a later import finds the same bank account again. This also applies to bank accounts that were renamed or merged, because their earlier names are kept.
   - **Portfolio**: each position of the portfolio blocks is assigned to an existing security, to a new one or to **Do not import**. A new position can get a depot.
   - **Fixed-term deposits**: each entry of a deposit block is assigned to an existing deposit, to **Several deposits …**, to **New fixed-term deposit**, to **Savings: {name}**, to **As a new savings account**, or to **Skip**. **Contract details** is optional. It needs an **Interest rate (%)** and a **Due on** date together. If the name also appears in the account balance check, **Skip** is preselected, because otherwise the money would count twice.

   **Next** stays disabled until every selected sheet has a valid month, every new account has a name, and no bank account is assigned to two names.
3. **Review**: the app compares the workbook with the bookings in the book. See the next section.
4. **Portfolio**: only with a portfolio block, see [Portfolio](#portfolio).
5. **Apply**: the summary shows the counts **New**, **Updated**, **Deleted** and **Ignored**. **Apply** writes the changes. See [Applying the changes](#applying-the-changes).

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

## Deposits

The review of the deposit block follows the same statuses as the bookings (see [Comparing the rows](#comparing-the-rows)). A balance that is only calculated by the app is not a conflict, and **Take Excel** is preselected. Before the start or after the end of a deposit, only **Keep app** is left.

Each change has a kind, **Interest** or **Deposit or withdrawal**. **Interest** is preselected if the contract credits interest in that month, or if the increase is at most 8 %.

### Totals of several deposits

If a name points to several deposits, the Excel sum is compared with the sum of their balances. **Assign the difference** gives the difference to exactly one of the deposits. **Keep app** leaves all balances as they are. The same Excel value is no conflict at the next import.

### MISSING IN EXCEL

A deposit that is missing from the Excel block gets the status **MISSING IN EXCEL** once, for the first month from which it is missing in all further sheets with a block. Its default action is **Keep in app**. The other action is **Mark as ended**. Sheets without a block change nothing.

## Portfolio

The portfolio blocks of all selected sheets are compared with the [portfolio](portfolio.md) together, position by position.

- In a book without trades, the positions in the first month of the file become **opening holdings**, without an invested amount. A position that appears later, or that is new in a book with trades, is shown as a purchase to decide.
- A change in the quantity from one month to the next is a difference. It can be added as a purchase or a sale, marked **estimated**, or left with **Leave**. A booking with a fitting amount in that month is offered as the source. A trade with a chosen booking takes its date and amount and is not marked **estimated**. A share received for free can be recorded as **Free credit (reward, staking, cashback)**.
- Monthly prices are taken over. A different price is listed. If only Excel changed, the Excel price is preselected. If only the app changed, the app price is kept. If both changed, a choice is needed.
- A file that starts before the opening holdings moves the start back. The holdings from the old start stay unchanged. If the invested amount is already set, a choice is needed: **Move the start, drop the invested amount** or **Keep the start**.
- **Add all** and **Leave all** decide many differences at once. **Next** stays disabled while a choice is open or a sale would exceed the holdings.

Bookings, balances and deposits are not changed by this comparison. Everything is applied together with the rest of the import, as one **Undo** step.

## Applying the changes

When **Apply** is chosen, the following happens in this order:

1. The app writes a backup of the book to the backups folder of the book. The newest 10 backups of each book are kept.
2. New categories and accounts are created. The column mappings are saved, so the next import of the same columns uses them. Opening balances and the imported file are stored.
3. The bookings are changed in one step. **Undo** in the toolbar of the **Transactions** page reverts this step. Newly created categories and accounts are kept.

The **Balances** of the import are changed in the same step.

Importing the same file again changes nothing that is unchanged. Only the differences from the last import appear in the review.
