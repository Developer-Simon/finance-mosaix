---
title: "Suggestions and rules"
---

# Suggestions and rules

The review of a bank statement import suggests a text and a category for each transaction. This page explains where the suggestions come from and how to change them.

![The rules view of the Categories page](../images/rules.png){: .only-light loading="lazy"}
![The rules view of the Categories page](../images/rules-dark.png){: .only-dark loading="lazy"}

Suggestions appear only in the review of a bank statement import. The text and the category are suggested separately. Nothing is booked without **Apply**, and every suggestion can be changed in the review.

## Where a suggestion comes from

For each field, the first source with a match is used:

| Order | Source | Shown as |
|---|---|---|
| 1 | An own rule, see [Rules](#rules) | **Rule** |
| 2 | Earlier bank statement bookings with the same counterparty | **learned: {n} bookings** |
| 3 | Other bookings (from Excel or entered by hand) whose text appears in the transaction | **from Excel: …** or **from booking: …** |
| 4 | Built-in keywords, for the category only, when a category with a matching name exists | **Keyword: …** |

Without a match, the text is the counterparty name in a readable form, or the operation when the statement has no counterparty. The category stays empty and is shown as **No category**.

With the assistant switched on, its suggestions are shown as **Assistant**. They replace the sources in this table, except an own rule, unless **Replace own rules** is on. A text or category set by hand always wins. See [Assistant](assistant.md).

The label **Text: …** means that only the text comes from one of these sources. The category has no suggestion.

### Learned suggestions

Learned suggestions come from earlier bank statement bookings with the same counterparty. The text is taken from the most recent booking. The category is taken when at least two thirds of the last 10 bookings with a category have it. Otherwise the counterparty is shown as **varies**, and no category is suggested.

These bookings do not teach a category:

- transfers between own accounts,
- corrections,
- split bookings. A split booking teaches its text only.

A combined booking teaches the category of each of its transactions, but not its text.

### Keywords

Keywords for expenses match outgoing amounts only. Keywords for income match incoming amounts only.

### Changing a suggestion

After a change to a row, the row shows **Apply to all {n} transactions from {party}**. The button applies the change to the other transactions of the same counterparty in the same import.

## Combination suggestions

When the transactions of a new import belong to counterparties that were combined in an earlier month, the review can suggest the same combination. The reference is the most recent earlier month in which all counterparties of the transactions occur. If they were combined in that month, the review asks **Combine as in {month}?** and takes over the text and the categories. Categories that were set by hand stay.

No combination is suggested when the number of transactions differs for a counterparty, when a row has no recognizable counterparty, or when suggestions are turned off for one of them, see [Rules](#rules). **Keep separate** hides the hint for this import. Nothing is combined without confirmation.

## Rules

Open **Categories** and choose **Rules**. The page has three groups:

- **Defined**: rules added by hand. They always apply first.
- **Learned**: counterparties learned from imported statements. Each entry shows its count, its text and its category, or **varies**.
- **Turned off**: counterparties for which suggestions are stopped.

Use **Search rules …** to find a rule.

### Adding a rule

Choose **Rule** to add a rule. The form has these fields:

- **Kind of rule**: **is** matches the whole counterparty. **contains** matches whole words in the counterparty or in the purpose.
- **Search word**: the text to match.
- **Text** and **Category**: what the rule suggests. Set one of them or both.

Choose **Save** to keep the rule, or **Cancel** to discard it. A search word can be used once per kind.

When several rules match, the order is: **is** before **contains**, then the longer search word, then the newer rule. This order is applied to each field separately.

### Learned entries

**Edit** on a learned entry opens the form with the counterparty, the text and the category of the entry. Saving creates an own rule of the kind **is**. The learned entry then no longer appears in the list.

**Stop suggesting** turns off suggestions for a counterparty. Own rules for that counterparty still apply. The counterparty moves to **Turned off**, where **Suggest again** turns the suggestions back on.

Rules are removed with **Delete**.
