---
title: "Reports"
redirect_from: /using/reports-overview.html
---

# Reports

The reports show what the bookings of a month or a period add up to. Four screens are available: **Overview**, **Trend**, **Net worth** and **Cash flow**. The month they start from is the month chosen in the header of the app, with **Previous month**, **Next month** and **Choose month**.

The reports read the bookings. The **Net worth** page, its card on the overview and the third chart of the trend also read the balances, fixed-term deposits, trades and prices.

## Overview

The overview shows the figures of the month chosen in the header of the app.

![The overview with the key figures, the monthly chart and the expenses by category](../images/overview.png){: .only-light loading="lazy"}
![The overview with the key figures, the monthly chart and the expenses by category](../images/overview-dark.png){: .only-dark loading="lazy"}

### Key figures

The figures of the month are:

- **Income**, with its change against the month before
- **Expenses**, with its change against the month before, and the average of the expenses per month, shown as "Ø … per month"
- **Saved**, which is income minus expenses, with its change against the month before
- the savings rate, which is **Saved** divided by income. It shows a dash when the income is zero or less.

The average covers the months of the last twelve months that have bookings.

If the month has no bookings yet, the overview shows the note that there are no bookings in this month.

### Net worth

The card **Net worth, {month}** shows the net worth at the end of the month chosen in the header, with its change against the month before. Below it, a bar divides the total into its layers, and each layer shows its amount and share. A note under the amount names the prices that are carried forward or missing in the portfolio.

The card appears as soon as the book has a fixed-term deposit or a portfolio trade. Without one, net worth is shown on its page only. Click the card to open [Net worth](reports-wealth.md).

### Monthly chart

The chart shows income and expenses for the twelve months that end with the chosen month. The chosen month is drawn in full colour, and the others are lighter. Click a bar to choose that month.

### Expenses by category

The list shows the expenses of the month by main category, largest first, with the share of each category in the total. Expenses without a category are listed as **Uncategorized**. Click a main category to show its subcategories. Only amounts above zero are listed.

### Balance difference

The tile **Balance difference** appears as soon as a bank balance is entered for the month. It shows the difference from the **Balances** page, or **{n} of {m} recorded** while some balances of the month are missing. Click the tile to open [Balances](balances.md).

## What is counted

Every booking line is counted by the kind of its category. The kinds are set in the [Categories](categories.md) page.

| Kind | How it is counted |
|---|---|
| **Income** | Counted as income. |
| **Expense** | Counted as expenses. |
| **Savings/Investment** | Counted as invested. It does not reduce **Saved**, which is income minus expenses. |
| **Transfer** | Not counted in any total. |
| **Uncategorized** | Counted as income if the amount is positive, and as expenses if it is negative. |

**Saved** is income minus expenses. The **Invested** amount and the **Kept** amount are shown on the cash flow screen only.

## Further pages

- [Trend](reports-trend.md): the months of a period, with an account or a category filter.
- [Net worth](reports-wealth.md): the money on accounts, in savings, in fixed-term deposits and in the portfolio at the end of each month, and why it changed.
- [Cash flow](reports-cash-flow.md): where the income of a period went.
