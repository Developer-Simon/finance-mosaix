---
title: "Data"
redirect_from: /using/import.html
---

# Data

The **Data** group of the sidebar holds the pages that bring data into the book, take it out and organise it.

## Importing

Bookings come into the book from Excel workbooks, balances come from bank statements as PDF, and trades come from [broker documents](portfolio-documents.md). All of them start on the **Import** page in the sidebar.

![The Import page with the field for choosing files](../images/import.png){: .only-light loading="lazy"}
![The Import page with the field for choosing files](../images/import-dark.png){: .only-dark loading="lazy"}

Choose **Choose files …** or drop the files on the page. The file extension decides the import:

- `.xlsx` files are imported as Excel workbooks. One workbook is imported at a time. See [Importing Excel](import-excel.md).
- `.pdf` files are read as bank statements, deposit confirmations and broker documents. Several PDFs can be imported at once. See [Bank statements (PDF)](import-statements.md) and [Documents and bookings](portfolio-documents.md).

Excel and PDF files cannot be imported together. Start one import for each kind.

Before an import is applied, the app writes a backup of the book. Each applied import is one step that **Undo** reverts.

## Further pages

- [Creating Excel](export.md): a yearly Excel ledger from the book.
- [Categories and accounts](categories.md): the categories, their types and the accounts.
