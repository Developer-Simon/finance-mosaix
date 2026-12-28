---
title: "Linking and splitting"
---

# Linking and splitting

This page describes how bookings are linked to fixed-term deposits and how a deposit is split into contracts. The deposits themselves are described on the [Savings & deposits](deposits.md) page.

## Linking bookings

A booking is linked to a fixed-term deposit with one of three roles: **Opening**, **Interest** or **Repayment**. Linking does not change the booking. A linked repayment ends the fixed-term deposit on the date of the booking.

The app only suggests bookings. A link is never made automatically. The suggestions are:

| Role | Amount | Date |
|---|---|---|
| **Opening** | exactly the deposit amount, as an outflow | 5 days before to 14 days after the start |
| **Interest** (only with yearly payout) | 65 % to 100 % of the calculated interest | 5 days before to 31 days after the anniversary |
| **Repayment** | the balance before the last credit up to the balance including the credit | 5 days before to 31 days after the due date |

The ranges leave room for withheld taxes.

Choose **Link a booking …** or **Choose another …** to find a booking. The search covers the text, the note and the amount. It shows at most 50 bookings. **Counts as** is preselected and can be changed. Corrections and bookings that are already fully distributed are not listed.

Choose **Share between deposits** when one booking pays several deposits. Each deposit gets its own part of the booking. All parts have the same sign, and together they are at most the amount of the booking. The rest may stay open. **Check the shares** appears when the booking has become smaller later. **Remove link** only releases the part of this deposit.

If no single booking fits, a suggestion is made for several contracts together. This applies to contracts that share an Excel name and have the same date.

**Virtual booking …** is for money that never arrives on an account. It records two bookings on the same account, so the account balance stays the same. It is only offered when no opening is linked to the deposit.

## Splitting a deposit

![The split dialog of a deposit](../images/deposits-split.png){: .only-light loading="lazy"}
![The split dialog of a deposit](../images/deposits-split-dark.png){: .only-dark loading="lazy"}

A deposit is split when one entry, often from Excel, combines several contracts. Choose **Split …** in the side panel of the deposit. Choose **Add contract** for each further contract. Each part is a fixed-term deposit or a savings plan. A split has at least two results. A kept remainder counts as one of them.

**Remainder:** If the first row has no interest rate, start or term, it keeps its name and stays a fixed-term deposit without contract data. Alternatively, one of the contracts receives the remainder. A remainder that is still open blocks **Split**.

If the contracts add up to more than the current balance, a note appears. Splitting remains possible. Months in which the total differs from the balance are listed with both amounts.

Linked bookings are suggested in proportion to the parts. The amounts can be changed.

One **Undo** step reverts the split. The old Excel name then points to all parts. For the total rows in an Excel import, see [Totals of several deposits](import-excel.md#totals-of-several-deposits) in the Excel import page.
