---
title: "Privacy"
---

# Privacy

This page lists what the app stores, where it stores it, and when data leaves the computer.

## Without the assistant

Without the assistant, books, bank statements and suggestions stay on this computer. The app does not connect to a bank or a price service and has no cloud service of its own. With the assistant switched on, data leaves the computer through the connected agent, see [The assistant](#the-assistant).

The app runs a server on this computer for its own window. By default the server listens on `127.0.0.1` only, so no other computer can reach it.

The Flatpak package for Linux has no network permission. The Windows installer does not set such a restriction.

The browser opens only when a statement is submitted with **Submit as issue …**, see [Submit a statement](#submit-a-statement).

## Stored in the book

The book keeps these files and data:

- The complete PDF of each bank statement that was applied, as it was received.
- For each transaction of a statement: the counterparty, the IBAN of the counterparty, the purpose and the original text line.
- For each Excel workbook: the last 3 versions with the same file name, as they were received.
- The assistant's notes, its settings for the book and its consents, see [The assistant](#the-assistant).

A deposit confirmation is not stored as a file. For a fixed-term deposit the book keeps the contract data (amount, rate, start, term and interest), the contract reference (`FDA_…`) and the name that was chosen. The PDF, the account holder's name, the date of birth, the IBAN and the customer number of the confirmation are not stored.

A broker document (settlement, depot statement or interest settlement) is not stored as a file either. The book keeps the trades, prices and interest rates read from it, the reference of the document or, without one, its key figures, the value date and the depot number. The PDF, the name, the address and the tax details are not stored. For a skipped or cancelled document, the book keeps its reference and key figures such as ISIN, date, quantity and amount. Quantity differences that were left are kept too. The IBAN of an interest settlement is added to the chosen bank account if that account has none.

The stored files are part of the book file, so every backup of the book contains them too. **Undo** reverts the bookings of an import. It does not remove the stored PDF.

A password encrypts the whole book, including these files. Backups made before the password was set stay unencrypted.

Files that are rejected, and imports that are not applied, are not stored.

## The assistant

The assistant is optional and switched off by default. When it is on, the transactions, earlier bookings and notes that are released are sent to the connected agent. They do not travel through a connection of the app. The app opens no network port for the assistant. The agent reaches the app through a local socket and a secret that is stored in a file readable only by the user account.

- Before the first message, the app asks for consent. The transactions of an import need a consent of their own. Earlier bookings and notes do not: with their switch on, the first consent is enough.
- A balance difference sends the bank balances and the booked balances of the affected months, plus the amounts and dates of the bookings and statement rows of that account. Names and texts are sent as codes, but amounts and dates can still allow conclusions. Amounts can be obscured, which is not a protection against recalculation.
- Released data is sent with each request that needs it. When **Use notes** is on, the agent is instructed to read the notes before its first reply in a session.
- What the agent has received stays in its own history. Switching off, clearing the history and deleting notes do not take it back. What the agent or its provider does with it is outside the app.
- Whether the data stays on this computer depends on the agent. It stays only if the agent runs a local model. The app cannot check which model an agent uses.
- IBANs, card numbers and long digit strings are masked in transaction texts, earlier bookings and category names. They are not masked in the text of a message or in notes. Names of private persons are not recognized.
- Fixed-term deposits, deposit confirmations, broker documents and the portfolio are not sent to the agent. A booking linked to a deposit or to a trade is an ordinary booking and can be released as **Earlier bookings**.

See [Limits](../using/assistant.md#limits) on the assistant page for more.

## Submit a statement

When a bank is not listed, a statement can be anonymized and submitted as a GitHub issue. The steps are:

1. The anonymization runs on this computer. Nothing is uploaded.
2. Each word of three or more characters that is not on the list of common statement words is replaced. Numbers of four or more digits, IBANs, e-mail addresses and codes are replaced as well, including codes in groups such as `ABC_123_456`. A date of birth is replaced completely. It is recognized by its label or because it is at least 16 years old. In all other dates only the year is shifted, day and month stay. Amounts and percentages are changed. A term such as `12 months` is replaced. If the start date and the end date are recognized, the end date is calculated from the start date and the new term.
3. The check looks for the own names entered in the dialog and for leftover values. If it finds one, the submission stops. The report on the finding stays in memory and is not saved.
4. The anonymized PDF, a JSON file with the text items and a text file with the layout are saved in the folder `submissions` in the app's user data folder. The original file is not saved.
5. **Submit as issue …** opens a prefilled GitHub issue in the browser. The file is dragged into the issue by hand. The app itself sends nothing to GitHub. The upload happens when the issue is submitted in the browser.
6. A GitHub issue is public. Everyone can read it.

**Discard** deletes the folder of an anonymized statement at once. When the app starts, it deletes folders in `submissions` that are older than 7 days.

## Limits

- The automatic check does not find everything. Look at the preview before submitting. Enter the own name in **Own name (optional, separate several with a comma)** before anonymizing.
- A name stays if it is shorter than three characters or is also a word on the list of common statement words.
- The bank name, the layout and the labels of the statement stay readable.
- Scanned PDFs without text are not accepted.
