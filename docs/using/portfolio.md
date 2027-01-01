---
title: "Portfolio"
---

# Portfolio

The **Portfolio** page shows the securities of a book: what is held, what it was bought for and what it is worth at the end of the month chosen in the header.

![The Portfolio page with the portfolio value, the chart and the positions](../images/portfolio.png){: .only-light loading="lazy"}
![The Portfolio page with the portfolio value, the chart and the positions](../images/portfolio-dark.png){: .only-dark loading="lazy"}

Holdings are not typed in month by month. They result from trades: purchases, sales and the other kinds listed below. Only the price of each security is entered per month.

## Where the data comes from

- **Import documents** reads settlements and depot statements of supported brokers, see [Documents and bookings](portfolio-documents.md).
- An Excel workbook with the block **Portfolio / Wallet** brings opening holdings, changes in quantity and monthly prices, see [Excel import](import-excel.md#portfolio).
- **Add trade** enters a single trade by hand.

The app does not fetch prices from the internet.

## Value and charts

The top of the page shows the selected month. **View** switches between three views:

| View | Head and chart |
|---|---|
| **Value** | **Portfolio value** with the change since the previous month, split into **Prices** and **Purchases and sales**. The chart shows the portfolio value and the invested amount; the gap between the lines is the price gain. |
| **Performance** | The price gain since purchase. Under **Include**, **Sales** and **Dividends** add the realised gain and the dividends. |
| **Dividends** | The dividends of the year through the month, the last 12 months and the total since records started. |

**Period** shows **1 year** or **All**. The performance view also offers **Line** or **Bars** as **Chart type**; bars show the change per month. **As table** lists the numbers of the chart.

Future months have no prices yet, so the page shows the current month instead. A month before the first trade offers **Go to the first month**.

## Positions

The table lists one row per security, ordered by value, with the price history of 12 months, the shares, the price, the value and one column that follows the view: **Price gain**, **Performance** or **Dividends, 12 months**. Sold positions are collected below the others.

A price is entered directly in the table. The field also takes a calculation such as `1234.5/10`. When a month has no price of its own, the row says which price is used:

| Note | Meaning |
|---|---|
| **As of** a month | The last earlier price is carried forward. |
| **Purchase price** | There is no price yet, so the price per share of the first purchase is used. |
| **Price from** a month | Only a later price is known. |

Missing prices are counted above the table, and the **Portfolio** menu item gets a dot.

A position marked **estimated** contains a trade that was derived rather than read from a receipt, for example from the change in quantity in a workbook. Editing such a trade, matching it with a [document](portfolio-documents.md) or aligning it with its booking removes the mark.

## One security

A click on a row opens its sheet with the value, the **Return**, the dividends per year, the shares per depot, all trades and the price per month with its source (**Manual**, **Excel** or **Statement**).

![The sheet of one security with its return, depots, trades and prices](../images/portfolio-sheet.png){: .only-light loading="lazy"}
![The sheet of one security with its return, depots, trades and prices](../images/portfolio-sheet-dark.png){: .only-dark loading="lazy"}

A trade in the sheet can be opened to **Edit** or **Delete** it and to link its booking, see [Link a booking](portfolio-documents.md#link-a-booking).

The menu **More actions** offers:

- **Edit security**: name, ISIN and symbol.
- **Merge**: moves all trades to another security. If a month has two prices, the price of the target stays.
- **Delete security**: removes its trades and prices. The bookings stay.

## Kinds of trades

| Kind | Meaning |
|---|---|
| **Purchase** | Shares and the amount paid, including fees. **Free credit (€0)** records shares received for free, for example as a reward or cashback. |
| **Sale** | Shares and the amount received after fees and taxes. |
| **Dividend** | The amount credited after tax. |
| **Split** | The ratio between old and new shares. |
| **Opening holding** | Shares already held at a cut-off date. The invested amount is optional. |
| **Transfer** | Shares move from one depot to another depot or to another bank. |

A trade cannot be dated in the future. A sale or transfer of more shares than held is rejected.

## How the figures are calculated

- A sale takes the oldest shares first, from the chosen depot and from shares without a depot.
- The **realised gain** of a sale is the amount received minus what those shares cost.
- The **price gain** is the value of the held shares minus their invested amount.
- The value of a position is the number of shares times the price of the month.

An opening holding without an invested amount uses its market value in the first month as a substitute. Such a security is left out of every performance figure until the amount is entered with **Add invested amount**, either per share or as the total purchase value.

## Depots

A depot is optional on a trade. **Manage depots** adds, renames and archives depots and sets the **Cash account** a depot settles through. A depot with trades can only be archived. An archived depot is no longer offered for new trades, and its history still counts.

## Elsewhere in the app

The portfolio counts towards [net worth](reports-wealth.md), the [trend](reports-trend.md) and the card on the [overview](reports.md). Purchases and sales do not change net worth; they move money between an account and the portfolio.

Every change on this page is one step that **Undo** takes back.
