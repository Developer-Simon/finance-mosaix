---
title: "Transactions"
---

# Transactions

Bookings are entered and edited in a spreadsheet-style grid. The page shows one month at a time.

![The list view of the Transactions page](../images/transactions.png){: .only-light loading="lazy"}
![The list view of the Transactions page](../images/transactions-dark.png){: .only-dark loading="lazy"}

## Views

The grid has two views, switched with the buttons **List** and **Monthly matrix**. The app remembers the view used last.

- **List** shows one row per booking with date, account, text, category and amount.
- **Monthly matrix** shows one row per booking and one column per category. A booking split over several categories fills several columns. The **Total** row sums each column.

![The monthly matrix with one column per category](../images/transactions-matrix.png){: .only-light loading="lazy"}
![The monthly matrix with one column per category](../images/transactions-matrix-dark.png){: .only-dark loading="lazy"}

## Months

Use **Previous month** and **Next month** to move through the months. **Choose month** opens a picker with **Previous year** and **Next year**. Months that contain bookings are marked in the picker, see the legend **Month with bookings**.

When the date of a booking is changed to another month, the booking moves there, and the app says so.

## Entering bookings

Click **Booking** to add a row. Use **Search** to find bookings by text.

- **Date**: enter `2026-06-03` or the German form `03.06.` or `03.06.2026`. Without a year, the year of the month shown is used.
- **Amount**: enter a number such as `-12.50`. Enter a formula that starts with `=` to calculate it, for example `=-145-500`. The formula is calculated exactly and rounded to cents at the end. It is stored with the booking, so the way the amount was reached stays visible. A formula may be up to 200 characters long.
- **Category**: choose a category from the list. Categories are created in the Categories page first.

The app shows an error next to the field when a value cannot be read, for example an unknown date or an unknown category.

The account of a booking is a booking account, see [Categories and accounts](categories.md). Bank accounts and their booking account are set with **Manage accounts** on the [Balances]({{ '/using/balances.html#bank-accounts' | relative_url }}) page.

## Splitting a booking

![The split area of a booking with its partial amounts](../images/transactions-split.png){: .only-light loading="lazy"}
![The split area of a booking with its partial amounts](../images/transactions-split-dark.png){: .only-dark loading="lazy"}

A split divides one booking into partial amounts, each with its own category. Open the split area of a booking, or press Ctrl/⌘+Shift+A on the current row.

In the split area, the **Total amount** is set. Click **Add partial amount** to add a part and choose its category. The remainder shows what is still not assigned. Click **Apply** to save, or **Cancel split** to remove the split.

## Combining bookings

Several bookings can be combined into one. Select at least two rows, open the context menu and choose **Combine**. A click on a row number selects the row. Hold Ctrl/⌘ to add single rows, or Shift to add a range. When the bookings cannot be combined, the menu shows the reason instead. The bookings must be in the same account and in the same month. Transfers, correction bookings and counter-bookings cannot be combined. The Delete key deletes the selected rows, and **Undo** brings them back.

The result depends on the categories:

- Bookings with the same category give one amount. It is written as a formula, for example `=4.10-1.08`.
- Bookings with different categories give one partial amount per category.

The date and the text come from the largest of the bookings, and the notes are joined. Combining is one undo step, so **Undo** reverts it. Links to a fixed-term deposit and to trades of the [portfolio](portfolio.md) move to the new booking. When the bookings belong to different fixed-term deposits and mix incoming and outgoing amounts, or when their shares together would be larger than the new booking, the menu shows **Not for different fixed-term deposits** as the reason. See [Linking and splitting](deposits-bookings.md).

**Separate** appears only for a booking that was made from at least two statement transactions. It creates one booking for each transaction. **Separate** is blocked when the amounts or the month no longer match the transactions, or when the booking is linked with Excel or a counter-booking. A booking entered by hand can only be separated again with **Undo**.

## Merging duplicate bookings

Sometimes two bookings stand for the same transaction, for example one from Excel and one from a bank statement. **Combine** would add their amounts. To keep the amount once, open the context menu and choose **Merge duplicate …**. With two selected rows, the comparison opens directly. With one row, choose the second booking first. The search covers all months.

The comparison shows both bookings side by side. For each difference, choose the value to keep. Date, account and amount are preselected from the statement, text and category from the other booking. The remaining booking keeps the Excel number, the statement transactions and the links of both, so a later import recognizes it. **Undo** restores both bookings.

## Counter-bookings

A partial amount can be linked to a partial of a booking imported from Excel, which is a counter-booking. Click **link …** on a partial and search with **Search counter-booking**. The linked partial takes the opposite amount of its counter-booking, so the two always match. Only partials with the same category can be linked, and links cannot be chained. **Remove link** breaks the link again.

## Assigning interest

The row menu has the entry **Assign interest …**. It decides whether a booking counts as interest of an account:

- **Detect automatically** applies the automatic detection to the booking again.
- **Not interest** marks the booking as not interest.
- **Interest: {name}** counts the booking as interest of the account with that name.

## Undo and redo

Use **Undo** and **Redo** in the toolbar, or the keyboard:

- Ctrl/⌘+Z undoes the last change.
- Ctrl+Shift+Z or Ctrl+Y (Windows and Linux) redoes it. On macOS, use ⌘+Shift+Z.

In a text field, undo and redo apply to the text in that field.

## Paste and keyboard

Copy cells from a spreadsheet and paste them into the grid. Cells that cannot be applied are skipped, and the app reports how many.

Press Tab to move across the columns and Enter to finish the row. Enter then moves to the row below, in the column where the Tab sequence started.

Ctrl/⌘+PageUp and Ctrl/⌘+PageDown switch to the previous and next month.

## Footer

The footer shows the number of bookings and their balance. When rows are selected, it also shows the sum of the selection.
