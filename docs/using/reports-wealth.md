---
title: "Net worth"
---

# Net worth

The net worth page shows how much money the book holds at the end of each month, in accounts, savings, fixed-term deposits and the portfolio, and why it rose or fell compared with the month before. It is in the reports menu, after **Trend**.

![The net worth page with the headline, the chart, the change and the composition](../images/wealth.png){: .only-light loading="lazy"}
![The net worth page with the headline, the chart, the change and the composition](../images/wealth-dark.png){: .only-dark loading="lazy"}

The page shows **Net worth**. Purchases and sales do not change it; they appear in the change as money moved between the account and the portfolio.

The page only reads the balances, bookings, trades and prices. It does not change them.

## Four layers

Net worth is the sum of four layers:

| Layer | Contains |
|---|---|
| **Accounts** | Current accounts and broker cash accounts without an interest rate. |
| **Savings** | Savings accounts and accounts with an interest rate. |
| **Fixed-term** | Fixed-term deposits and savings plans, at their balance at the end of the month. |
| **Portfolio** | The value of all positions at the prices of the month. The layer is shown once the book has a trade. |

If a position has no price in a month, the last known price applies. Before the first price, the price per share of the first purchase applies, and failing that the first later price. A position without any price counts as 0. Such a layer is hatched in bars and dashed in lines, and the month stays complete.

The balance of a bank account in a month is taken from the first of these that applies:

1. The balance recorded on the [Balances](balances.md) page.
2. Otherwise, the balance that the bookings give, if this bank account is the only one assigned to its booking account.
3. Otherwise, the last recorded balance.

The second and third cases are **carried forward**, and a month with carried balances is not complete. Before the first recorded balance an account does not count. An archived account counts only up to its last recorded balance. The balance of a fixed-term deposit follows from its contract and is never carried forward.

## Period and month

The period ends with the month chosen in the header of the app, and never after the current month. Choose its length with **Period**:

- **12 months** and **24 months** end with the chosen month.
- **Calendar year** is the calendar year of the chosen month.

The default is **12 months**. The chart shows every month of the period. Months before the first recorded balance, fixed-term deposit or portfolio trade show 0, and months after the current one carry the last balance forward, hatched in bars and dashed in lines. These months cannot be selected.

A book without any recorded balance starts at the earlier of the first fixed-term deposit and the first portfolio trade.

The period stays where it is while you hover over or click in the chart. It moves only when the month chosen in the header lies outside it.

## Headline

The headline shows the figures of the selected month:

- **Net worth** with the month and the change compared with the previous month. The change is replaced by **Previous month incomplete** when one of the two months is incomplete, and by **Balances are missing, the last known ones apply** when the month is carried forward.
- **Reach** is the number of months the money on accounts and savings would last. It is the sum of accounts and savings divided by the average monthly expenses, rounded down to whole months. The average covers the last twelve months up to the selected month that have bookings, as on the [Overview](reports.md#overview). Without expenses, or with a negative balance, the reach shows **–**.

Below the headline, the amounts of the three layers are shown.

## Chart

The chart shows one month per column or point. Switch between the two displays with **Display**:

- **Bars** (the default): each month is one stacked column. Accounts are at the bottom, then savings, then fixed-term deposits, then the portfolio. Carried-forward layers are hatched.
- **Lines**: the lines are stacked. Each line is the sum of its layer and of all layers below it, so the top line is the net worth. The areas between the lines are lightly filled. Carried-forward sections are dashed.

The choice of display is kept for the trend as well, until the app is closed.

Hover over a month to show its figures in the headline. Reach, change and composition stay with the selected month. Moving the pointer out of the chart returns to the selected month. Click a month, or use the left and right arrow keys while the chart has focus, to select it. This also changes the month in the header of the app.

**As table** replaces the chart with a table of the months, with a column for each layer and the total. Carried-forward months are marked in the table.

## Due fixed-term deposits

If a fixed-term deposit is due in the selected month, a note names it with the date it has been due since. Until the repayment is linked, its amount may count twice. **Review** opens the savings and deposits page.

## Change

The change compares two complete months:

- The end is the last complete month of the period.
- The start is the last complete month before the period. If there is none, it is the first complete month in the period.

The heading names both months. If there are not two complete months, the card says that the comparison needs two months with complete balances.

Each row adds to the change. The rows are:

| Row | Meaning |
|---|---|
| **Saved** | Income minus expenses in the months of the comparison, including savings interest. |
| **Fixed-term interest** | Interest received on fixed-term deposits that is not already in **Saved**. |
| **Price changes** | Gains and losses of the positions, including fees and gains from sales. Purchases, sales and opening holdings are not part of it. |
| **Other investments** | Money invested or withdrawn that is only booked or only recorded in the portfolio. Money moved into a fixed-term deposit does not show here, because the rising deposit balance cancels it out. |
| **Transfers** | Transfers, for example cash withdrawals. |
| **Newly recorded** | Starting balances of accounts and fixed-term deposits, and the opening holdings of the portfolio at their value, that appear in the comparison. Their names are listed below. |
| **Unexplained** | Changes of the balances that the bookings do not explain. **Check balances** opens the [Balances](balances.md) page. |

Rows with 0 are left out, except **Saved** and **Unexplained**. The **Total** at the bottom is the change of the net worth.

The following rules keep the rows from counting an amount twice:

- Interest is not counted twice. If a linked interest or repayment booking has income or expense lines, their sum is deducted from the interest. The result is at least 0 and at most the interest amount.
- Interest that the calculated balance of a fixed-term deposit already contains counts as **Fixed-term interest**, even if the interest of the contract is still expected.
- A new account counts as **Newly recorded** when its first balance makes **Unexplained** smaller in its month. An account that was filled by a transfer is therefore not counted twice. Several new accounts are checked one after another in their order.
- A fixed-term deposit without a linked investment booking counts as newly recorded. This does not apply when a booking of the same amount, of the kind savings/investment or transfer, appears in its first month or the month before.

## Composition

**Composition** lists the accounts and fixed-term deposits with their balance at the end of the selected month. A balance that is carried forward says **Balance from** with its month, or **per bookings** when it comes from the bookings. A fixed-term deposit that is due is marked **due**. The portfolio is one row, with its number of positions and value at the end of the month.

Each row is a link, marked with an arrow: an account opens the balances, a fixed-term deposit opens the savings and deposits page, and the portfolio opens the Portfolio page.

## Empty states

Without any recorded balance, fixed-term deposit or portfolio trade, the page explains that net worth adds up balances, fixed-term deposits and the portfolio, and offers **Open balances**.

## Known limits

- If the investment booking of a fixed-term deposit falls in another month than the start of its contract, the two cancel out only when both months are in the compared period. Otherwise the amount shows under **Other investments**.
- A fixed-term deposit without contract data shows its interest as interest only once the changed balance is marked as interest. Until then, the increase counts under **Other investments**.
- A purchase booked as an expense or without a category reduces **Saved** and shows with the opposite sign under **Other investments**.
