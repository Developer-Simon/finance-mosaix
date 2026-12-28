---
title: "Savings & deposits"
---

# Savings & deposits

The **Savings & deposits** page shows the accounts with interest and the fixed-term deposits side by side, for the month chosen in the header.

![The savings and deposits page with the header, the accounts and the balances per month](../images/deposits.png){: .only-light loading="lazy"}
![The savings and deposits page with the header, the accounts and the balances per month](../images/deposits-dark.png){: .only-dark loading="lazy"}

Savings accounts still count as cash, fixed-term deposits do not. A change to a deposit changes neither **Balances** nor the difference there. For the total of all accounts, savings and deposits over time, see [Net worth](reports-wealth.md).

## Header

The header shows the total of savings and deposits for the month, with these figures:

- **available now**: the money that can be used at once. **fixed** shows the part that is bound in deposits, with the note **{amount} of it due** for the part that has reached its due date. **next maturity {date}** gives the next due date.
- **Interest received, {year}**: the interest received from January to the shown month.
- **Deposit interest expected by end of {year}**: the interest still expected from the deposits until the end of the year after the shown year.

Interest amounts are **before tax**.

If a balance is missing for at least one account, the header shows **Balance missing for at least one account** instead of a complete total.

## Accounts and contracts

The list covers three years, starting with the shown year. It lists the accounts first, then the fixed-term deposits by due date, and the entries without contract data last. A click on an entry opens its details in a side panel.

![The side panel of a deposit](../images/deposits-sheet.png){: .only-light loading="lazy"}
![The side panel of a deposit](../images/deposits-sheet-dark.png){: .only-dark loading="lazy"}

## View

The chart has two views:

- **Balances** shows the months of the year.
- **Interest** shows this year and the next one. The expected interest is shown as its own segment.

**As table** shows the same figures as a table.

## Adding a fixed-term deposit

Choose **Add deposit**, then the type **Fixed-term deposit**. The fields are:

- **Name**
- **Amount in €**
- **Interest rate in % per year**
- **Start**
- **Term in months**, from 1 to 360
- **Interest**, which sets how the interest is credited:

| Interest | Credit | Balance |
|---|---|---|
| **at the end of the term** | once at maturity, without compounding | rises up to maturity |
| **credited yearly, compounding** | on each anniversary, the rest at maturity | rises at each credit |
| **paid out yearly to the current account** | on each anniversary, the rest at maturity | stays the same |

## Adding a savings plan

Choose **Add deposit**, then the type **Savings plan**. The fields are:

- **Instalment in €**
- **Frequency**: **monthly**, **quarterly** or **yearly**
- **Starting capital in € (optional)**
- **Term in months (optional)**

Interest is credited yearly on 31 December and compounds. The last credit is made at maturity. Without a term, the plan shows **no end date**. It never becomes due, and its preview shows no totals.

## Balance per month

The **Balance per month** section shows the last six months of the deposit. Each balance has a source: **computed**, **manual** or **Excel**.

Click a balance to enter a real one. A calculation that starts with `=` works here too. An empty field restores the computed balance. The months after an entered balance are computed from that last entered balance.

## Due deposits

A fixed-term deposit that has reached its due date adds a dot to **Savings & deposits** in the menu. The hint with the button **Review** appears on the page itself.

The amount counts as bound until a repayment is linked or **Mark as ended …** is chosen. Until then, the money can also be on the current account.

- **Undo ending** reverts the ending by hand.
- **Reinvest amount …** appears after a linked repayment and fills in a new contract with the amount.

Linking bookings and splitting a deposit are described in [Linking and splitting](deposits-bookings.md).

## Calculated and received interest

The interest that a contract calculates is **before tax**. With a linked repayment, the interest received is the amount transferred minus the balance before the last credit.

Interest that is paid out counts as received only with a linked booking. Without one, it counts as expected.

## Entries without contract data

An entry from Excel without contract data shows **Term missing** and the button **Add details**. Its last balance continues unchanged.

## Accounts with interest

Savings accounts always appear here. Current and clearing accounts appear when they have an **Interest rate in % per year**, and then with their whole balance. This fits accounts that combine several roles, such as the Trade Republic account.

On a current or clearing account, income counts as interest only if the statement or the booking text contains “Zins” or the word “interest”. On these accounts, interest linked to a deposit is counted with the deposit and not again here.

Interest counts from income and from saving/investment categories, where only credits count. A booking that is not detected can be assigned to an account by hand with **Assign booking**. An interest booking can be marked as **Not interest**. Both are possible from the row menu under **Bookings** and in the side panel of the savings account.

**Rate changes** in the account dialog store a rate with its start date. The side panel then lists the rates for the shown year and the following one under **Rate history**.

**Check the interest rate** appears when the last three interest credits match a different rate than the recorded one. The comparison uses the average balance and allows for withholding tax. The side panel then asks whether to record the rate. The suggested value can be overwritten before it is recorded, with **Record** or **Not now**.

The balance of an account is the entered balance. If there is none, it is the booked balance, when the booking account belongs to this bank account only. Interest is shown as **cannot be determined** when the account has no booking account or shares it with another bank account.

**Known limit:** On a savings account, every income booking counts as interest, including one linked to a fixed-term deposit. Such interest is counted twice in the total, for example 300 € of linked interest counts as 600 €. Mark the booking as **Not interest** to count it once.

## Converting and deleting

**Convert to savings account** is offered only for running fixed-term deposits without contract data. Balances and Excel names move along. Links to bookings are removed, and the bookings remain.

**Convert to fixed deposit** is offered only for savings accounts without bank statements. Only entered balances move along. The interest rate and the booking account are dropped.

**Delete** removes the balances and links of a deposit. The bookings are kept. Every step on a fixed-term deposit can be reverted with **Undo**. The interest rates of the accounts cannot.

## Not included

The page does not include taxes, the exemption order (Freistellungsauftrag), automatic bookings or automatic renewal of deposits.
