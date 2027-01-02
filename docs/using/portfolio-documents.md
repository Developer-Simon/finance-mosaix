---
title: "Documents and bookings"
---

# Documents and bookings

Settlements and depot statements of brokers fill the [portfolio](portfolio.md) with trades, prices and interest rates, without typing them in.

## Supported documents

| Broker | Documents |
|---|---|
| Trade Republic | Settlements for purchases and sales, including savings plan, round up and saveback; dividends; incoming depot transfers; depot statement (**Depotauszug**) and wealth overview (**Vermögensübersicht**); interest settlement (**Abrechnung Zinsen**) |
| Scalable Capital | Settlements for purchases, savings plans and sales; dividends; incoming securities; depot statement |
| Baader Bank (Scalable depots) | Settlements for purchases, cancellations (**Storno**), mergers (**Fusion**) and outgoing securities |

The documents are the German PDF files of the brokers. Other forms, such as a sale settled by Baader Bank or an outgoing transfer of Trade Republic or Scalable Capital, are rejected with **Bank or document not supported**. A document whose amounts do not add up is rejected with **Amounts in the document do not add up**. Nothing is guessed, and a file is never taken over in part. The cash balance in a wealth overview of Trade Republic is listed as **Not read: Cash**.

## Import

**Import documents** on the **Portfolio** page opens the same import as [bank statements](import-statements.md). Both kinds of files can be added together, up to 200 files per import.

1. **Files**: each file shows its kind, date and number of positions.
2. **Accounts**: a new depot number is assigned to an existing depot or to a new one. The app remembers the choice. The interest settlement also needs its bank account. The step is skipped when everything is known.
3. **Review**: trades, depot statements and interest.
4. **Import**: the counts of trades, prices and rates, with **Go to portfolio**.

![The review step of a broker document import](../images/documents-review.png){: .only-light loading="lazy"}
![The review step of a broker document import](../images/documents-review-dark.png){: .only-dark loading="lazy"}

**Next** stays disabled until every open choice is made. The app writes a backup of the book before it applies the import. The whole import is one **Undo** step.

## Review of trades

Trades are grouped by security. A security is recognized by its ISIN, then by its symbol, a name chosen earlier or the same name. Otherwise **Create new** is preselected. **Open only** hides the groups without an open choice.

The app compares each document with what is already there:

| Case | Preselected |
|---|---|
| The document was imported before | Only counted as already imported. |
| The document was skipped earlier | **Skip** |
| An estimated trade from Excel has the same kind and month, or one from a depot statement has the same or a later date | The document reduces the estimate by its number of shares: **replaces {n} estimated pieces**. A remainder stays **estimated**. |
| A trade entered by hand or from Excel has the same kind and quantity, at most 5 days apart. For a dividend, the kind and the date count. | **supplements the entry from {date}**. With several matches the choice stays open. |
| The purchase or sale is dated on or before an opening holding entered by hand or from Excel | **Skip**, as it is **included in the opening balance**. |

A sale of more shares than held blocks the import until the missing purchase is added or the sale is skipped. A cancellation and its trade in the same import cancel each other out. For a cancellation of a trade that is already in the book, **Remove** is offered.

## Depot statements

A depot statement provides prices and checks the quantities.

- A missing price is taken over. A price entered by hand or from Excel with a different value is a conflict: **Take statement** or **Keep**.
- When the quantity differs, the difference can be added as a purchase, a sale or an opening holding, or left as it is. Shares without a depot that explain the difference can be assigned to this depot.
- Added trades are marked **estimated**. A purchase or sale uses the price of the statement, or the price in the app when the statement does not list the security. Without any known price, the purchase or sale cannot be added. An opening holding uses the purchase value printed in the statement. Without one, the invested amount is missing and can be added later.
- **Take all**, **Keep all**, **Add all** and **Leave all** decide many rows at once.

## Interest statements

The interest settlement of Trade Republic checks the clearing account. New interest rates are entered with their first day. A rate that differs from the one in the app needs a choice. The interest booking is searched at most 5 days from the booking day. For a matching booking that does not count as interest yet, **Count as interest** is switched on and can be switched off. A different amount is shown, and the booking is not changed.

## Link a booking

A document never creates a booking. Money moves on the account, so the booking comes from a [bank statement](import-statements.md), from Excel or from manual entry.

- A booking with the same amount, at most 5 days from the trade date or the value date, is offered. A single match is preselected. Only purchases, sales and dividends get a booking.
- **Booking not found** does not block the import. A bank statement imported later shows **belongs to {kind} {name}** on the matching row, with **Link to this trade**.
- On the **Portfolio** page, a trade in the sheet of a security can be linked or unlinked at any time. Linking an estimated trade to a booking with the same amount takes over amount and date and removes **estimated**. When the amounts differ, **Align** does the same.

## Transfers and mergers

A **transfer** moves the oldest shares to another depot. Their invested amount stays, and there is no gain. The review asks for the other depot, or for **Other depot** when it belongs to another bank. An incoming transfer from **Other depot** is recorded as an opening holding. The review offers a field for its invested amount. Without the amount, the security is left out of the performance figures. An incoming and an outgoing document of the same security and quantity, at most 14 days apart, become one transfer.

A **merger** replaces one security with another. It appears as a sale of the old and a purchase of the new security on the same day. The new security takes over the invested amount, and a tax deducted shows as a loss of the sale.
