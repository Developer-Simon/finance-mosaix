---
title: "Categories and accounts"
---

# Categories and accounts

The **Categories** page manages categories and the rules that suggest them. Accounts are managed in a separate dialog.

## Categories

The **Categories** page has two views, **Categories** and **Rules**. The **Rules** view is described in [Suggestions and rules](suggestions.md).

![The categories view of the Categories page](../images/categories.png){: .only-light loading="lazy"}
![The categories view of the Categories page](../images/categories-dark.png){: .only-dark loading="lazy"}

Categories have two levels: main categories and subcategories. Deeper levels are not possible.

- **Add main category** creates a main category. A new main category is an expense, unless its type is changed afterwards.
- **Add subcategory** creates a subcategory under a main category. It takes the type of its main category, which can be changed afterwards.
- Double-click a name to rename the category. Selecting the name and pressing Enter also starts renaming. Enter saves and Escape cancels.
- **More actions** opens the other actions for a row.

### Types

Every category has one of four types: **Income**, **Expense**, **Savings/Investment** or **Transfer**. Click the type icon to switch to the next type, or choose a type from the list next to the name.

The type decides how a booking counts in the reports. Savings/Investment counts towards “Saved”. Transfers count neither as income nor as expense. Income and expenses appear as they are. The Overview and Cash flow reports use these types for their figures.

### Own transfers

**Use for own transfers** sets a transfer category as the category for transfers between own accounts. The category then shows the label **Own transfers**. Only categories of the type **Transfer** offer this action.

### Merging and deleting

**Merge into …** moves every booking of a category into another category. The category that was merged is then removed. A category with subcategories cannot be merged, and bookings cannot be moved into a main category that has subcategories.

**Delete** removes a category only when no booking uses it and it has no subcategories. Otherwise the app asks for a merge instead. Rules that only set this category are removed with it. Rules that also have a text stay and lose their category.

## Accounts

Accounts are managed in the **Manage accounts** dialog. Open it from **Transactions** or from **Balances**.

![The Manage accounts dialog with accounts and bank accounts](../images/accounts.png){: .only-light loading="lazy"}
![The Manage accounts dialog with accounts and bank accounts](../images/accounts-dark.png){: .only-dark loading="lazy"}

The dialog uses these terms:

- **Account**: the account that bookings belong to, such as a current account or a savings account.
- **Bank account**: an account with an IBAN, an institution and a type. The type is **Current account**, **Savings account** or **Clearing account**. Bank accounts hold the balances and receive the statement imports.

An account can have several bank accounts, and each bank account belongs to one account. An account with exactly one bank account appears as one entry. Renaming, archiving, restoring and deleting then act on both.

### Creating accounts

Choose **New account** and enter a name. Turn on the switch **With bank account** to enter the IBAN, the institution and the type of the bank account as well.

**Add bank account** adds a further bank account to an account. **Detach bank account** removes the link, and the bank account stays in the list without an account. **Move up** and **Move down** change the order of the entries.

### Archiving, deleting and merging

**Archive** hides an account from the choices for new bookings. Its existing bookings stay. **Restore** brings it back.

**Delete** removes an account only when it has no bookings and no opening balance. An entry with exactly one bank account deletes that bank account too, but only when it has no balances and no statements. An entry with several bank accounts cannot be deleted. Use **Archive** instead when deleting is not possible.

**Merge into** moves the bookings, the opening balances and the bank accounts of an account into another account. Choose the target under **Merge into**, then choose **Merge**. The merged account is then removed.
