---
title: "Creating Excel"
---

# Creating Excel

Finance mosaix can write a year of the household ledger to an Excel workbook (`.xlsx`). Open **Create Excel** in the sidebar.

![The export screen with the year, the content and the preview of the workbook](../images/export.png){: .only-light loading="lazy"}
![The export screen with the year, the content and the preview of the workbook](../images/export-dark.png){: .only-dark loading="lazy"}

## Choosing the file

- **Year**: choose the year with the stepper. The years offered are the years that contain bookings, plus the current year and the next year.
- **Content**: **With bookings** writes the bookings of the year. **Empty template** writes the same layout without bookings. It lists the accounts that are not archived, and any account with a starting balance.

Changing the year sets **With bookings** for the current year and earlier years, and **Empty template** for later years. The preview shows the file name, the sheets with their number of bookings, and any warnings. Choose **Create Excel file …** to save the file.

The file name follows the language of the app: `Haushaltsbuch 2026.xlsx` in German and `Household ledger 2026.xlsx` in English. An empty template gets the suffix ` (Vorlage)` or ` (template)`.

Dates and notes of bookings are not exported. Physical assets are not included.

## What the file contains

The first sheet is the **Monthly overview**. It has one row per month with:

- the start balance of the month,
- the change in the month,
- the end balance,
- the balance per Excel (only when a stored opening balance differs from the computed start),
- for each account, the change and the balance.

The overview has a total row and two charts: one for the end balances, with the total and one line per account, and one for the monthly change.

Each month is a sheet of its own, named for example `Juni 2026` or `June 2026`:

- Row 2 shows the main categories, and row 3 the subcategories as column headers. The columns are `Nr.`, the description, one column per category, the running cash balance and the account.
- Row 4 is the opening balance. It links to the monthly overview.
- Rows from row 5 hold the bookings. Empty rows follow, so that the sheet has at least 60 rows and 10 spare rows after the last booking.
- The row `Balance:` at the end is followed by a row that sums each category column.

Below the `Balance:` row, a balance check lists the balance of each bank account of the month. It has these parts:

- the label `Account Balance Check:` (in a German export: `Kontostandkontrolle:`), with one line per bank account and its balance,
- the row `Total:` (`Summe:`), which adds up these balances,
- **Diff**, in the same row as `Total:` and to its right. The value is in the row below. It is the cash balance of the `Balance:` row minus the total. The app shows the difference the other way round, as bank balance minus bookings.

**Diff** stays empty while a balance of the month is missing. Without bank accounts, the block is not written.

Below the balance check, a table `Fixed Deposit:` (`Festgeld:` in a German export) lists the fixed-term deposits, with one row for each deposit that has a balance in this month or the previous month. Its columns are `Name`, `Rate`, `Due`, `Start`, `In/Out`, `Interest` and `Balance`. The row `Total:` (`Summe:`) below the rows adds up the balances. With fewer than four category columns, only the name and the balance are written. The table is missing in the empty template and when there is no fixed-term deposit. `Balance:` and **Diff** do not change.

With bookings, each month up to the last month with data also has the block `Portfolio / Wallet` (`Depot / Wallet` in a German export). It lists the positions with quantity, previous price, price, change and value, and the running portfolio value. A price that is not recorded for the month itself has a yellow cell. A position sold completely in a month appears once more, with a total value of 0.

The block does not hold depots, dividends, splits or links to bookings. It is missing in the empty template and in months without a position.

Column structure:

- A main category with subcategories gets one column per subcategory. A category without subcategories gets one column.
- A category that is used in the year but has no column of its own is appended at the end. The preview counts these columns.
- Bookings without a category go to a last column named Uncategorized (in a German export: Ohne Kategorie).

Cells keep their form where Excel can show it:

- An amount with a formula, such as `=-145-500`, is written as an Excel formula.
- The remainder of a split booking is a formula: the total minus the other parts.
- A counter-booking link refers to the cell of the linked booking, when that booking is a single plain line.
- Several partial lines in the same category are combined into one cell. The preview reports how many bookings are affected.
- A link that cannot be written as a reference is written as a fixed value. The preview reports it.

## Warnings

The preview lists these warnings. They do not stop the export:

- booking lines without a category, per month,
- bookings combined into one cell, per month,
- linked amounts written as fixed values, per month,
- categories without a column of their own, as additional columns,
- a year without a stored opening balance.

## Importing the file again

The file can be imported back with [Importing Excel](import-excel.md). Importing it into the book it came from normally changes nothing. A booking entered in the app that Excel cannot hold exactly, such as one with several partial amounts in one category or a link written as a fixed value, can show up as **NEW** in the review. Choose **Skip** for it, so that it is not added twice. Importing it into a new book creates the bookings with the amounts and categories of the file. Their dates are set to the first day of the month and marked as estimated, because the file does not contain dates.

When the file is imported again, only the name and the balance of each fixed-term deposit come back. In a new book, the contract data and the links of the deposits are therefore missing.

In a new book, the portfolio comes back as opening holdings without an invested amount, later changes in quantity and monthly prices. Depots, dividends, splits, exact trade dates, fees and links to bookings are missing.

## Copying bookings into an existing workbook

Finance mosaix always creates a new workbook. It does not add bookings to a workbook that already exists. A booking from a bank statement can be copied by hand into a copy of the exported workbook, for example the yearly export. When that workbook is imported next time, the copied row is matched with the statement booking. Choose the link to the statement booking rather than **New booking**, so that the booking is not added twice. See [Rows that are already booked from a statement](import-excel.md#rows-that-are-already-booked-from-a-statement).
