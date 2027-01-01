---
title: "Bank statements (PDF)"
---

# Bank statements (PDF)

Bank statements as PDF add the transactions of an account to the book and record its balances. The import runs in four steps: **Files**, **Accounts**, **Review** and **Import**. The **Accounts** step is skipped when every IBAN in the statements already has an account.

![The review step of a bank statement import](../images/statements-review.png){: .only-light loading="lazy"}
![The review step of a bank statement import](../images/statements-review-dark.png){: .only-dark loading="lazy"}

## Supported documents

The app recognizes these documents by their content:

- comdirect Finanzreport, for the current account (**Current account**) and the call money account (**Savings account**).
- Trade Republic account statement, for the clearing account (**Clearing account**).
- Scalable Capital statement, for the clearing account (**Clearing account**) and the call money account (**Savings account**).
- Raisin deposit confirmation, for fixed-term deposits. See [Deposit confirmations](#deposit-confirmations).

A PDF can be up to 20 MB. Up to 200 files fit into one import. Password-protected PDFs and scanned PDFs without text are rejected. Other documents are rejected with **Bank or document not supported**. Settlements, depot statements and interest settlements of brokers are read as well, see [Documents and bookings](portfolio-documents.md).

Parts of a document that the app does not read are listed in the review as **Not read: …**. For a comdirect report, these are the parts that are not a current account or call money account. For a Trade Republic statement, this is the securities section.

A row that belongs to a trade in the portfolio shows **belongs to {kind} {name}**, see [Link a booking](portfolio-documents.md#link-a-booking).

## Files

The app checks each file in full. The opening balance plus the transactions must give the closing balance. A file that fails this check or cannot be read is rejected, with the reason, the page and the line where known.

If a file is rejected with **Balances do not add up**, but the transactions could be read, **Correct balances** opens the opening and closing balance of each account. **Calculate opening balance** and **Calculate closing balance** fill in one value from the transactions. **Accept** imports the file with the corrected balances.

An accepted file can be removed again with **Remove**. The **Next** button stays disabled until at least one file is accepted.

## Accounts

The **Accounts** step assigns one account to each IBAN on the statements. A new bank account needs a type: **Current account**, **Savings account** or **Clearing account**. **Next** stays disabled until every IBAN has an account.

When the statements contain several bank accounts, **Ignore** leaves one of them out of the import. At least one account has to be imported.

## Review

The review lists the transactions of each statement. Each transaction has a choice in the **Booking** column:

- **New** adds the transaction as a new booking.
- **Skip** leaves it out.
- **Link: …** attaches the transaction to an existing booking.

A transaction can be linked to a booking in the same account, in the same month, with the same amount. A single match is preselected. When there are several matches, the row shows **{n} matches: choose**, for example **2 matches: choose**. **Next** stays disabled until every such row has a choice. Linking takes the date from the statement and adds the statement text to the note of the booking. The text and the categories of the booking stay.

Several new rows can be combined into one booking. Each new row without a transfer has a checkbox. Once a row is selected, a bar shows the number and the total of the selection, with the buttons **Combine** and **Clear selection**. The group gets a text, and each row keeps its own category. The row shows **Becomes one amount** or **Becomes {n} partial amounts** to show the result. When a booking in the same account and month has the total amount, it is preselected as the link. When there are several such bookings, one of them must be chosen. **Separate** dissolves the group. In the last step, a group counts as one booking. Rows from two statements of the same account can be combined as well. The review can also suggest a combination from an earlier month, see [Combination suggestions](suggestions.md#combination-suggestions).

A row shows where a suggested text or category comes from. See [Suggestions and rules](suggestions.md) for the sources and how to change them. Suggestions of the assistant are shown as **Assistant**, see [Assistant](assistant.md).

Several transactions can add up exactly to the partial amounts of one split booking. They are then not booked again. The same applies to the single amounts of a combined booking. The row shows **part of Excel no. {nr}: {text}** or **part of booking of {date}: {text}**.

A transfer is a transaction with the opposite amount on another own bank account, at most 5 days apart, with the matching IBAN when the statement names one. A transfer without a chosen category shows **Own accounts**. When the other statement is missing, the row shows **Transfer, counterpart still missing**.

Transactions that are already in the book are only counted in the header. A transaction that was deleted or skipped in an earlier import shows **deleted earlier** or **skipped earlier** and is set to **Skip**.

When the balance at the end of one statement does not match the start of the next statement of the same account, the review shows a **Gap:** note. This usually means that a statement is missing. The import stays possible.

## Import

The last step shows the counts: **New**, **Linked**, **Skipped**, **Transfers** and **Balances**. **Apply** writes the import.

For each month that a statement covers completely, its balance is entered under **Balances**. A balance that is already entered with a different value stays as it is, and the difference is decided under **Balances**.

**Undo** reverts the bookings, links and balances of the import. Newly created accounts and the stored PDF files stay. The book keeps the PDF of each applied statement, with its backups, see [Privacy]({{ '/operating/privacy.html' | relative_url }}).

## Deposit confirmations

Raisin deposit confirmations can be added together with bank statements. Only amounts in euro and terms in months are read.

![The review of deposit confirmations](../images/confirmations-review.png){: .only-light loading="lazy"}
![The review of deposit confirmations](../images/confirmations-review-dark.png){: .only-dark loading="lazy"}

Each confirmation can be applied as **New deposit**, **Complete an existing one**, **Part of** or **Skip**.

- **Part of** is offered for fixed-term deposits without contract data that have a recorded balance. Several confirmations for the same deposit share it in one step, and the rest stays. Savings plans are not a target.
- **Complete an existing one** is preselected when exactly one deposit fits: one with the same amount, start and term. Otherwise it is preselected when exactly one deposit without contract data has the same last balance. Contract data that differs is replaced only after **Overwrite the contract data** is chosen.
- The document does not state how interest is paid. Up to 12 months, **at the end of the term** is preselected. Above 12 months, a choice is needed under **Interest**.
- A confirmation whose contract is already known shows **already imported as “{name}”**. After the deposit is deleted, the confirmation can be imported again.
- When the printed date is up to 7 days later than the start plus the term, the review shows the note **The document states {date}. Calculations use {computed}.** The calculation uses the computed date.
- The suggested name is German, also in the English app, for example “… 60 Monate”. It can be changed under **Name**.

The confirmations are applied together with the bank statements, in one step. The app writes a backup of the book before. The last step offers **Go to savings & deposits**.

## Bank not listed?

The **Import** page of the desktop app shows **Bank not listed?** with the button **Submit a statement**. A statement can be anonymized on this computer and submitted from there. What the anonymization keeps and what the submission sends is described on the [Privacy]({{ '/operating/privacy.html#submit-a-statement' | relative_url }}) page.
