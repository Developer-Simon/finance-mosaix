---
title: "Troubleshooting"
---

# Troubleshooting

This page lists common messages and what to do about them.

## Messages when opening a book

- **Wrong password** (the unlock screen): the password does not match the encrypted book. Enter it again. If you have forgotten it, the book cannot be opened, see [Passwords, backups and data]({{ '/operating/passwords-backups.html' | relative_url }}).
- **The book was not found.**: the book file is missing from the `books` folder of the data folder. Check the data location, and restore the book from a backup if you have one.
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

## The app does not start

- **Flatpak on Linux**: start the app from a terminal with verbose output:

  ```
  flatpak run --verbose io.github.developer_simon.finance_mosaix
  ```

  The output shows the reason for the error. Include it in a report.

- **Windows**: the installer is not signed yet, so Windows SmartScreen can block it. Follow the steps in [Installing and updating]({{ '/using/installation.html' | relative_url }}#windows).

## Reporting a problem

Report problems as an issue on GitHub at [github.com/Developer-Simon/finance-mosaix/issues](https://github.com/Developer-Simon/finance-mosaix/issues). Name the version of the app, your operating system, the exact message and what you did before it appeared. Do not attach a book file to a report, because it contains your bookings.
