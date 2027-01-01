---
title: "Troubleshooting"
---

# Troubleshooting

This page lists common messages and what to do about them.

## Messages when opening a book

- **Wrong password** (the unlock screen): the password does not match the encrypted book. Enter it again. If it has been forgotten, the book cannot be opened, see [Passwords, backups and data]({{ '/operating/passwords-backups.html' | relative_url }}).
- **The book was not found.**: the book file is missing from the `books` folder of the data folder. Check the data location, and restore the book from a backup, if one exists.
- **The book was created by a newer version of the app.**: the book was written by a newer version. Update the app.
- **The book index is corrupted.**: the file `books/books.json` in the data folder cannot be read. Keep a copy of the whole data folder and report the problem, see below.

## Messages when creating a book

- **A book with this name already exists**: names must be unique, and they are compared without regard to upper and lower case. Choose another name.
- **The book name is invalid.**: the name is empty or longer than 80 characters.
- **The password must be at least 8 characters long.**: choose a longer password.
- **Passwords do not match**: enter the same password twice.

## Messages in the Excel import

- **This is not an Excel file (.xlsx).**: only `.xlsx` files can be imported. Save the file as `.xlsx` in Excel and choose it again.
- **{n} conflicts open – please choose for each row**: the review has rows with the status **CONFLICT**. Choose what to do for each of these rows. The changes are applied only when every row has a decision.

## Messages in the lists

- **This name is already taken**: categories and accounts need unique names. Choose another name.
- **Still in use – merge it instead**: a category that still has bookings or subcategories cannot be deleted. Merge it into another category.

## Messages on the Import page

- **Only Excel files (.xlsx) and PDF files are supported.**: the file has another type. Choose an `.xlsx` workbook or a PDF file.
- **Excel and PDF cannot be imported together. Please pick one kind.**: start one import for each kind.
- **Excel files are imported one at a time.**: choose one workbook for each import.

## Messages in bank statement imports

A rejected file shows the reason, and sometimes the page and the line, for example `(page 2, line 14)`. Each reason has its own fix.

- **Not a PDF file**: the app reads only files whose content is a PDF. Choose the PDF that the bank provides.
- **File is damaged**: the app cannot read the PDF. Download the statement from the bank again.
- **Password-protected PDF, not supported**: the app cannot read a PDF that needs a password. Download a version without a password from the bank, if the bank provides one.
- **Scanned PDF without text, not supported**: the PDF contains only images. Download the digital statement from the bank.
- **Bank or document not supported**: the app reads the documents listed in [Bank statements (PDF)]({{ '/using/import-statements.html#supported-documents' | relative_url }}). Broker documents are listed in [Documents and bookings]({{ '/using/portfolio-documents.html#supported-documents' | relative_url }}). For another bank or document, use **Submit a statement** on the **Import** page, see [Privacy]({{ '/operating/privacy.html#submit-a-statement' | relative_url }}).
- **Document incomplete**: the file is cut short, so the app cannot read all of it. Download the complete statement or confirmation from the bank again.
- **Term and maturity date do not match**: the term and the maturity date in a deposit confirmation do not fit together, so the app does not read it. Download the confirmation from the bank again.
- **Balances do not add up**: the transactions do not match the opening and closing balance. If the transactions could be read, **Correct balances** sets the balances by hand, see [Bank statements (PDF)]({{ '/using/import-statements.html#files' | relative_url }}).
- **Line not readable**: a line of the statement has a layout that the app cannot read. Download the statement from the bank again. If the message stays, report the problem as described below.

## Messages about the portfolio

- **Amounts in the document do not add up**: the figures of a broker document do not fit together, so the app does not read it. Download the document from the broker again. If the message stays, report the problem as described below.
- **The sale on {date} exceeds the holdings.**: add the missing purchase, or leave out the sale.
- **The trade details are invalid.**: check the values of the trade and enter them again.
- **The booking already belongs to another deposit.**: shown as well when a booking of a deposit is linked to a trade. Remove the link of the deposit first.

## Messages about deposits

- **The name must have 1 to 60 characters.**: enter a name with 1 to 60 characters under **Name**.
- **The name is already in use.**: choose another **Name**. Names are compared without regard to upper and lower case.
- **The contract is already imported.**: the confirmation belongs to a deposit that is in the book. Set it to **Skip**.
- **This deposit is no longer available.**: choose another deposit, or **New deposit**. **Part of** offers only deposits without contract data that have a balance above zero.
- **Several confirmations use this deposit.**: only one confirmation can complete a deposit. Choose **New deposit** or another deposit for the others.
- **The contract data differs.**: check the values of the confirmation. Tick **Overwrite the contract data** to replace the stored values, or choose **New deposit**.
- **The amount is the entire balance. “Complete an existing one” fits here.**: choose **Complete an existing one** instead of **Part of**.
- **The confirmations add up to more than the balance.**: check the amounts and the balance of the deposit. Set a confirmation that does not belong to it to **Skip**.
- **The deposit details are invalid.**: check the values of the deposit and enter them again.
- **The booking already belongs to another deposit.**: remove the link to the other deposit with **Remove link**, then link the booking again.
- **Details for the interest calculation are missing or invalid: rate and a due date after the start.**: enter the **Interest rate (%)** and a **Due on** date after the **Start** date.
- **Two entries point to the same deposit.**: give one of the entries another deposit, or set it to **Skip**.
- **Two entries point to the same savings account.**: give one of the entries another target, for example **As a new savings account**, or set it to **Skip**.
- **The deposit has ended or not started in this month. Please check the mapping.**: check the mapping of the deposit in the Excel workbook, and the start and the term of the deposit.
- **The bank account has no ledger account assigned.**: assign a **Ledger account** to the bank account under **Manage accounts** on the **Balances** page. Until then, the interest is shown as **cannot be determined**.
- **Several bank accounts share the ledger account.**: give each bank account its own **Ledger account** under **Manage accounts** on the **Balances** page. Until then, the interest is shown as **cannot be determined**.

## Messages on the balances page

- **All bank balances of the month are needed before splitting.**: enter the balance of every bank account for that month first, see [Balances]({{ '/using/balances.html' | relative_url }}).
- **The IBAN is invalid.**: the check digits of the IBAN do not match. Enter the IBAN again and check every character.

## Messages in the accounts

- **The name “{name}” is already in use.**: choose another name.
- **Cannot be deleted: there are still bookings, an opening balance or several bank accounts. Archiving is possible.**: archive the account instead.
- **Cannot be deleted: there are still balances or statements. Archiving is possible.**: archive the bank account instead.

## Messages of the assistant

The agent shows these messages. See [Assistant]({{ '/using/assistant.html' | relative_url }}) for the setup.

- **Finance mosaix is not running or the assistant is switched off.**: the agent cannot reach the app. Open Finance mosaix, switch on the assistant under **Assistant**, and start the agent again.
- **Another agent is already connected to Finance mosaix. Stop here.**: only one agent can be connected at a time. End the other session, then send the start sentence again.
- **The assistant cannot accept the message right now.**: no agent is connected, a message is still running, the message is empty, or the consent or the released fields do not allow the transactions. Check the status line, wait for the running message or cancel it, and check the consent.
- **No agent connected**, although the command was run: the window with the command was closed, or the command was copied before the assistant was switched on. Keep the window open. If it was closed, copy the command again and run it.
- **{name} is not responding** (shown in the warning colour): the agent no longer waits for messages. Send the start sentence to the agent again.
- **No such file or directory**: the program reports this when the entry was pasted into a command field. Add the entry to the configuration file that the program names instead, see [Assistant]({{ '/using/assistant.html#switching-on-and-connecting' | relative_url }}).
- The agent has no Finance mosaix tools: it started while the app was off or the assistant was switched off. Switch on the assistant and restart the program.
- **No response for two minutes. The agent may be waiting for an answer.**: the agent may have asked a question in its own window. Answer it there.

## The app does not start

- **Flatpak on Linux**: start the app from a terminal with verbose output:

  ```
  flatpak run --verbose io.github.developer_simon.finance_mosaix
  ```

  The output shows the reason for the error. Include it in a report.

- **Windows**: the installer is not signed yet, so Windows SmartScreen can block it. Follow the steps in [Installing and updating]({{ '/using/installation.html' | relative_url }}#windows).

## Reporting a problem

Report problems as an issue on GitHub at [github.com/Developer-Simon/finance-mosaix/issues](https://github.com/Developer-Simon/finance-mosaix/issues). Name the version of the app, the operating system, the exact message and the steps before it appeared. Do not attach a book file to a report, because it contains the bookings. Do not attach a real bank statement either, because it contains real account data.
