---
title: "Balances"
---

# Balances

The **Balances** page compares the balance of each bank account at the end of a month with the balance that the bookings give, so that missing or wrong bookings show up.

![The balances page with the totals, the difference and the bank accounts](../images/balances.png){: .only-light loading="lazy"}
![The balances page with the totals, the difference and the bank accounts](../images/balances-dark.png){: .only-dark loading="lazy"}

The page shows the month chosen in the header of the app.

## Reading the page

The top row has three figures for all bank accounts of the month:

- **Per bank**: the balance of the bank accounts at the end of the month.
- **Per bookings**: the opening balance of the month plus its bookings.
- **Difference**: **Per bank** minus **Per bookings**. A positive difference means that the bank shows more than the bookings do.

Below, each booking account has a row with its bank accounts. The columns are **Per bank**, **Source**, **Per bookings** and **Difference**. The **Source** shows where the bank balance comes from: **Excel**, **Manual** or **Statement**. A balance from Excel is set by the Excel import, a balance from **Manual** was typed in, and a balance from **Statement** was taken from a bank statement.

## Entering a balance

Click the amount in the **Per bank** column to edit it. Enter an amount, or a calculation that starts with `=`, such as `=100+50`.

- **Enter** saves the value. Leaving the field saves it too.
- **Escape** discards the change.
- An empty field deletes the balance of the bank account for this month.

Undo and redo are the two buttons above the table.

## Balance from a statement

When a bank statement gives a different balance for the month than the one in the app, the row shows **Per statement** followed by the statement amount, with two buttons:

- **Take** uses the statement amount.
- **Keep** keeps the amount in the app.

A statement import keeps a balance that is already entered with a different value and leaves the decision to this page. The Excel import shows the same kind of conflict, see [Excel](import-excel.md) and [Bank statements (PDF)](import-statements.md).

## When no difference is shown

The difference stays empty while something is missing. The cell shows **{n} of {m} recorded** instead, with the number of balances entered and the number expected.

- The total difference appears when every bank account has a balance for the month.
- With more than one booking account, the difference per account shows a dash until the opening balance is split. See the next section.

## Split opening balance

With more than one booking account, the opening balance of the book must be split across the accounts before each account can show its own difference. The button **Split opening balance** appears when every bank account has a balance for the month and every bank account is assigned to a booking account.

The dialog shows a proposed amount for each booking account. When the book has an opening balance from Excel, the booking account of that balance receives the rest. Confirm with **Split** to save the split. The split applies from this month on.

Once a split exists, **Split again** repeats it with the balances of the current month. The button is enabled when the conditions above are met.

Until the split is done, the page shows the hint **A booking account is missing from the split of the opening balance.** when a new booking account with a bank account has a difference.

## Reconcile

When the difference of a booking account is not zero, the row shows **Reconcile**. It books the difference as a correction on the last day of the month:

- The text is **Balance correction** and can be changed.
- The category is **Correction (new, neutral)**, or another category.

If the account already has an open correction in this month, the dialog is titled **Adjust correction** and changes the amount of that correction by the difference. A correction that reaches zero is deleted.

Look for a missing or wrong booking first. The correction is the last step.

## Hints

The page shows these hints above the table:

- **Excel starts {month} {amount} higher than the end of the previous month.** The opening balance in the Excel file does not match the end of the month before. The variant **Excel starts {month} {amount} lower than the end of the previous month.** has the opposite direction. The hint does not appear for the first month with an opening balance.
- **The correction from {date} ({amount}) is still missing in Excel.** A correction made in the app is not yet in the Excel file.

## Bank accounts

**Manage accounts** opens the account dialog. A bank account has an **IBAN**, an **Institution**, a **Type** (**Current account**, **Savings account** or **Clearing account**) and a **Ledger account**, the booking account it belongs to. Accounts can be archived with **Archive**.

Every bank account can have an **Interest rate in % per year**. A current or clearing account with an interest rate also appears under **Savings & deposits**, with its whole balance. This fits accounts that combine several roles, such as the Trade Republic account. On these accounts, income counts as interest only if the statement or the booking text contains “Zins” or the word “interest”. Interest linked to a deposit is counted there and not again here.

Interest counts from income and from saving/investment categories, where only credits count. A booking that is not detected can be assigned to an account by hand, and an interest booking can be marked as not interest. Both are possible from the row menu under **Bookings** and in the side panel of the savings account. In the account dialog, **Rate changes** store a rate with its start date; the side panel then lists the rates for the shown year and the following one. If the last three interest credits match a different rate than the recorded one (compared with the average balance, also allowing for withholding tax), the side panel asks whether to record it. The suggested value can be overwritten before recording.

Each bank account has a **Merge with …** menu in the account dialog. It offers every other bank account, except one that has an IBAN when the bank account also has one.

- The merge dialog lists the months where both bank accounts have a balance and the balances differ.
- For those months the balance of the target bank account is kept. Months that only the merged account has are taken over.
- The merged bank account is removed.
- Afterwards, earlier steps can no longer be undone. Make a backup before merging, see [Passwords, backups and data](../operating/passwords-backups.md).

**Go to transactions** opens the transactions of the month.
