---
title: "Assistant"
---

# Assistant

The assistant suggests categories and short booking texts for the transactions of a bank statement import. It is optional and switched off by default. The import works without it.

![The assistant panel with a suggestion for one transaction](../images/assistant.png){: .only-light loading="lazy"}
![The assistant panel with a suggestion for one transaction](../images/assistant-dark.png){: .only-dark loading="lazy"}

## How it works

The app includes an MCP server. A chat agent that is already installed connects to it. The agent works with its own subscription, its free quota or a local model. The app needs no API key and no subscription of its own. Each message counts against the quota of the agent.

The panel sends a message to the agent when **Send** is pressed. The agent answers in the panel. Category suggestions appear only in the review of an import. Nothing is booked without **Apply**. A balance difference has its own suggestions, see [Clarifying a balance difference](#clarifying-a-balance-difference).

## Switching on and connecting

1. Choose **Assistant** in the title bar, then **Switch on**.
2. Under **Choose a program**, open the entry of the program to use. Each entry shows a cost note. The cost notes are dated December 2026 and carry no guarantee.
3. Follow the steps of the entry. Only one agent can be connected at a time.

**Claude** has two ways:

- **Terminal**: choose the model under **Model**. **Haiku** is set by default. The other choices are **Sonnet**, **Opus** and **Default**, which uses the model set in the program. Press **Copy** and run the command in a terminal. Keep the window open. Claude Code needs a Pro or Max subscription or API credit. The command turns off the built-in tools of Claude Code and uses only the MCP server of the app.
- **Desktop app**: add the shown configuration to `claude_desktop_config.json` under Settings → Developer, restart Claude Desktop and send the start sentence in a new chat. The built-in tools of Claude Desktop stay on. On Linux with Flatpak, the configuration starts the app through `flatpak run`, which may need extra file access.

The other entries are **OpenAI Codex**, **GitHub Copilot**, **Google Antigravity**, **Goose**, **LM Studio** and **Other program**. Add the shown entry to the file named in the entry, not to a command field. Restart the program, then send the start sentence to the agent. If the program asks for command, arguments and environment in separate fields, copy them from **Separately, for input fields**. Where possible, switch off the terminal and file access of the agent.

Tested: Claude Code and GitHub Copilot. Claude Desktop connected to the MCP server, but a full chat round is not tested yet. The other programs can be connected but are not tested.

## Status

The line under **Assistant** shows the state:

- **Switched off**: the assistant is off.
- **No agent connected**: no agent is connected.
- **{name} connected**: the agent waits for messages.
- **{name} is not responding**: the agent no longer waits for messages. Send the start sentence to the agent again.

With Claude Code, the line also shows **Cache: {n} min left**. See [Keep cache warm](#settings).

## Asking for suggestions

In the review step of an import, the button **Suggestions for {n} transactions** opens the panel and fills in the message. It does not send the message. Press **Send** to send it. The button shows **Suggestion for 1 transaction** when only one transaction is left.

Outside the review and a balance difference, the panel only chats. The selection area shows **No special integration on this page**, and no transaction is attached.

Transactions attached to a message:

- **Transactions** sets which rows are attached: **Without category** (default) or **All**. With **Without category**, rows that already have a category from a rule, an earlier booking or a keyword are not attached.
- Transfers between own accounts, linked rows and skipped rows are never attached.
- Counterparties in the group **Turned off** under **Rules** are never attached.
- With **All**, rows whose category was chosen by hand are attached too.
- The agent may propose only categories that can be booked. A main category with subcategories is not offered.

## Clarifying a balance difference

On the **Balances** page, **Clarify with assistant** next to a difference opens the panel with a prepared message. Nothing is sent until **Send** is pressed.

The message holds the difference and the bookings of the account, from the month after the last month with a difference of 0 up to the chosen month, plus seven days before and after, marked as outside. Names and texts become codes such as `Name 1`, accounts `Account A`. Notes, purposes, IBANs, categories and file names are not sent. Above **Send**, a line lists what leaves, and **All transmitted details** shows the exact lines. Above 300 bookings and rows, the app asks for a later start.

With **Obscure amounts**, all amounts and balances are multiplied by a random whole factor chosen per conversation. Sums still match, but this is **not protection against recalculation**: the factor follows from the common divisor of the amounts. The switch takes effect in the next conversation once amounts have been sent.

Suggestions carry the source **Assistant** and the word **Probably**. **Merge as duplicate …** opens the comparison, and **Show booking** opens the bookings, where **Split …** separates a booking. A probable missing booking has no button, only a hint to import the statement again. The effect is calculated by the app, not taken from the agent. A booking changed since the message shows a note and no button.

## Choosing what is sent

The selection stays available during the whole import. It is saved per book and applies from the next request.

| Setting | Default | What is sent |
|---|---|---|
| **Counterparty** | on | The counterparty of each attached transaction. |
| **Purpose** | on | The purpose of each attached transaction. |
| **In/out** | on | Only whether the amount is incoming or outgoing. |
| **Amount** | off | The amount without its sign. |
| **Date** | off | The booking date. |
| **Account** | off | The name of the account. |
| **Category names** | always | The category names. They are needed for matching. |
| **Earlier bookings** | off | Text and category of earlier bookings, up to 30. The period is **3 months**, **12 months** (default) or **All**. |
| **Use notes** | on | The notes of the book, see [Notes](#notes). |
| **Replace own rules** | off | Off: a text or category set by an own rule stays. On: the suggestion of the assistant replaces it. |

For counterparties of Trade Republic and Scalable Capital, the name and the purpose are in one field. That field is sent only when both **Counterparty** and **Purpose** are on.

The panel shows an example of one transaction as it would arrive.

IBANs and card numbers in transaction texts, earlier bookings and category names are replaced with `•••`. Digit strings of eight or more digits are replaced too. The message text is sent as typed. Notes are not masked, see [Limits](#limits).

**Earlier bookings** can reach the agent with any message, not only in the review, if the agent asks for the transactions.

## Consent

Before the first message, the app asks for consent. The first consent covers messages without transactions. Sending transactions needs a consent of its own, so the app asks again before the first message with transactions. The second consent applies to the transactions of an import only. Earlier bookings and notes need no consent of their own: when their switch is on, the agent can read them after the first consent. The consent is kept per book. Choose **Cancel** to stop, or **Release and send** to send.

A balance difference needs a consent of its own, the third one. Amounts, dates and balances leave the app with it, so the earlier consents do not cover it.

## Seeing what was sent

Each time the agent reads transactions or notes, the chat shows an expandable line, for example **{n} transactions and category names sent**. It opens a table of the sent fields. Under **Unchanged text**, the exact text sent to the agent is shown.

## Reviewing suggestions

Suggestions show the source **Assistant** in the review. A category or text set by hand wins over a suggestion.

**Discard suggestions** under a reply takes back the suggestions of that reply. Nothing is booked until **Apply**. Suggestions that arrive after **Next** are not booked.

## Notes

When the agent is asked to keep a decision, for example where the bookings of a club go, it saves a note. The chat then shows **Remembered: …** with **Undo**. The settings show the list **Notes**, where a note can be removed with **Delete**.

A book keeps up to 50 notes of up to 200 characters each. Notes are stored in the book, so they are part of every backup. With **Use notes** off, no note is read or saved. The list stays in place.

## Panel

The width of the panel can be changed by dragging its edge. **Clear history** deletes the chat history in the app. With **Disconnect agent**, the agent is disconnected as well. The agent keeps its own history.

## Settings

The settings have the following switches:

- **Assistant**: when off, the agent is disconnected.
- **Button in the title bar**: when off, the button and the panel are hidden and the assistant is switched off.
- **Keep cache warm**: off by default. It has an effect only with Claude Code. Each wake-up uses tokens. The app keeps waking the agent for up to 4 hours after the last message from the app. The app assumes that the prompt cache of Claude Code lasts one hour after the last request.

## What is not kept

The chat and its log disappear when the book is closed, when its password is set or changed, when another book is opened, and when the app restarts. Notes, the selection and the consent stay in the book.

## Limits

- Suggestions can be wrong. Check each one in the review.
- Counterparties and purposes are text from the bank. The app tells the agent to treat them as data, but this does not prevent a language model from being misled.
- Names of private persons in counterparties and purposes are not recognized and not masked.
- Switching off a field stops sending it from the next request on. What was already sent stays with the agent.
- Notes are not masked. A note that contains an IBAN or a card number keeps it.
- An agent with file or terminal access can read the book file directly. A password encrypts the book, see [Passwords, backups and data](../operating/passwords-backups.md).
- Agents other than Claude Code are disconnected after 15 minutes without a message from the app.
- Amounts and dates can reveal people and merchants, for example a salary or a rent. Codes are pseudonyms, not full anonymization.
- If the agent has already read names in the same session, it knows them. The app warns about this and explains how to start again with **Clear history** and **Disconnect agent**.
- **Wocheneinkauf** from Excel and **REWE** from a statement get different codes. Duplicates then match only by amount and date.
- The other half of a duplicate on a different account is not in the message.
