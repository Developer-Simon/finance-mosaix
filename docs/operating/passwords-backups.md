---
title: "Passwords, backups and data"
---

# Passwords, backups and data

This page covers passwords, the automatic backups and where the app stores the books.

## Passwords

A book can be encrypted with a password. The password is set when the book is created or later, in the book menu under **Password …**. The dialog title is **Set password** for a book without encryption and **Change password** for an encrypted one. The password has at least 8 characters.

- **Change password** replaces the password of an encrypted book.
- **Remove encryption** stores the book unencrypted. The app asks for confirmation first.
- **Lock book** closes the book. An encrypted book then asks for its password again when it is opened.

Before a password is set, changed or removed, the app creates a backup of the book (see below).

There is no recovery. The app cannot reset or show a forgotten password, and an encrypted book cannot be opened without it. Keep the password somewhere safe.

## Backups

The app creates a backup copy of a book in these cases:

- before an Excel import is applied,
- before a bank statement import is applied,
- before bank accounts are merged,
- before a password is set, changed or removed,
- when a book created by an older version of the app is opened and its database has to be migrated.

A backup is a copy of the book file taken at that moment. The app keeps the 10 newest backups of each book and deletes older ones. A backup contains everything the book contains, including the stored bank statement PDFs, see [Privacy]({{ '/operating/privacy.html' | relative_url }}).

A book that a newer version of the app has opened cannot be opened with an older version. A backup made before the update still opens with the older version.

Backups are stored in the folder `backups` inside the data folder (see below), in one subfolder per book. The subfolder is named after the book id, and each file is named `<book id>-<YYYYMMDD-HHmmss-SSS>.mosaix`. The time in the file name is UTC.

The app has no screen to restore a backup. To go back to a backup by hand:

1. Close the app completely.
2. Find the id of the book in the file `books/books.json` in the data folder. The id is the field `id` of the book.
3. Keep a copy of the current book file `books/<book id>.mosaix`.
4. Copy the backup to restore into the `books` folder and name it `<book id>.mosaix`, replacing the file there.
5. Start the app again.

A backup of an encrypted book needs the password that was valid when the backup was made.

## Where the data is stored

The data folder holds the `books` folder with the file `books.json` and one `.mosaix` file per book, and the `backups` folder.

- **Flatpak on Linux**: `~/.var/app/io.github.developer_simon.finance_mosaix/data/finance-mosaix`
- **Windows**: `%APPDATA%\Finance Mosaix`
- **Other location**: if the environment variable `MOSAIX_DATA_DIR` is set, the app uses that folder. The Flatpak launcher also uses it when it is set.

Copy the whole data folder while the app is closed to make a full backup of all books.
