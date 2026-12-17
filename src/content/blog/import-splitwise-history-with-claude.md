---
title: How to move your Splitwise expense history to SplitPro with Claude
description: Bring past expenses, dates, splits, and settle-ups from Splitwise into SplitPro by connecting Claude to your account and uploading your Splitwise exports.
date: 2026-12-17
author: KM Koushik
tags: Splitwise, Guides
---

SplitPro's built-in [Splitwise importer](/blog/move-from-splitwise-to-splitpro) brings over your groups, their members, and your overall balance with each friend. If you only need your current balances going forward, use that instead. It takes a couple of minutes.

If you want your past expenses in SplitPro too, with their original dates, descriptions, categories, splits, and settle-ups, you can connect Claude to SplitPro and let it import your Splitwise export files for you.

One rule before you start: do not import starting balances with the built-in importer and then also ask Claude to add past expenses for the same friends, or those balances will be counted twice. Pick one method per group or friend.

## Step 1: Export your data from Splitwise

Splitwise's help center lists two ways to get your data out:

- **Spreadsheets (CSV), one per group or friendship.** Works on free and Pro Splitwise accounts.
  - On the web: open the group or friendship, click the settings icon, and click **Export as spreadsheet**.
  - On mobile: open the group or friendship, scroll right in the top header menu, and tap **Export**.
- **Full account export (JSON).** Splitwise Pro accounts can download a JSON backup on the web under your display name, **Your account**, **Advanced features**, and **Download JSON backup**. Free accounts can email Splitwise support to ask for a full account export.

Each spreadsheet has one row per transaction, with a Cost column for the total and one column per person showing how that row changed their balance (positive when they paid or made a payment, negative when they borrowed or received a payment), plus a **Total balance** row at the bottom. Export every group and friendship you want to bring over.

## Step 2: Set up your friends and groups in SplitPro first

Claude can read your friends and groups, add or fix expenses, and record settle-ups, but it cannot create groups or add new friends. Everyone in an expense must already be in your SplitPro account, and everyone in a group expense must already be in that group. Unarchive any archived group first, since archived groups are read-only.

Set this up at [splitpro.app](https://splitpro.app) in one of two ways:

- **If you have a Splitwise JSON backup:** open **Account > Import from Splitwise**, choose the file, **untick all friends** so no starting balances are imported, leave your **groups** ticked, and tap **Import**. That creates your groups and adds their members by email with zero balances. Add any friends you only split with outside groups as well.
- **If you only have spreadsheets:** create each group in SplitPro and add your friends by email.

Friends do not need to sign in right away. Once they sign in with that email, their expenses and balances will already be there. If a friend already uses SplitPro with notifications on, give them a quick heads-up before importing, since each added expense sends normal notifications.

## Step 3: Connect Claude to SplitPro

You can connect SplitPro in Claude on the web, desktop, or mobile (see the [Claude setup guide](/docs/connect/claude)):

1. Open **Settings > Connectors** in Claude and choose **Add custom connector**.
2. Name it **SplitPro** and paste https://mcp.splitpro.app.
3. Choose **Add**, then **Connect** next to SplitPro.
4. Sign in to SplitPro when it opens in your browser and choose **Read and write** access.

On Claude Team and Enterprise plans, an organization owner adds the connector first. If you have a folder of exports on your computer and use Claude in your terminal, you can connect [Claude Code](/docs/connect/claude-code) instead.

## Step 4: Import one file at a time

Start with one small group or friendship rather than uploading everything at once. Working one file at a time makes it easy to catch name mismatches or unusual rows early.

Open a chat in Claude, attach one Splitwise file, and send a prompt like this:

> Import my Splitwise history from this file into my SplitPro group called "[Group name]".
>
> Before adding anything:
> 1. Check my SplitPro account to find the group and match each name in the file to the right member. Ask me if anyone is missing or unclear.
> 2. Tell me how many expenses and settle-ups are in the file, the date range, and the currencies used.
> 3. Preview the first 3 rows so I can check the dates, payers, and splits.
>
> Once I confirm, import the rows in order:
> - Skip any "Total balance" summary row at the bottom.
> - Keep each row's original date, description, currency, and category.
> - Record payment rows as settle-ups, not as expenses.
> - Flag any spreadsheet row where more than one person has a positive number, since a spreadsheet does not show who paid how much, and ask me before adding it.
>
> When finished, check my SplitPro balances for this group and compare them with the file.

For one-to-one expenses outside a group, give your friend's name instead of a group name. Check Claude's name matches and preview rows, then tell it to proceed.

## Step 5: Check your balances

When Claude finishes a file, compare the balances in SplitPro with Splitwise (or the total balance row in your spreadsheet). If anything is off, ask Claude to compare what it added against the file and edit or delete the mistake before moving to the next group.

If you used Simplify Debts in Splitwise, who owes whom inside a group can look slightly different in SplitPro, because SplitPro tracks balances per pair inside ongoing groups. Each person's overall net balance in the group should still match.

## Pacing larger histories

SplitPro allows up to **30 changes a minute, 500 an hour, and 2,000 a day** across your account (see [rate limits](/docs/guides/rate-limits)).

A group with 50 to 200 rows takes a few minutes. For larger histories, import in batches across a few sessions. If Claude pauses because of a limit, wait for it to reset and ask Claude to check what is already in SplitPro and pick up from the next row.

## What does not carry over

- **Receipt photos and comments:** Splitwise spreadsheets do not include them, and the connector does not upload attachments or comments.
- **Exact payer amounts on multi-payer spreadsheet rows:** SplitPro supports multiple payers on one expense, but Splitwise spreadsheets only show each person's net balance change per row, not how much each payer put in. When importing from spreadsheets, review any multi-payer rows Claude flags so you can confirm who paid what.
- **Repeating bill schedules:** Past bills arrive as normal dated expenses. Set up active repeating bills like rent again in SplitPro.
- **Currency conversions:** SplitPro keeps every balance in its original currency rather than converting them into one.

## Common questions

### Can I disconnect Claude after importing?

Yes. Open **Account > API & AI** in SplitPro to disconnect Claude, or remove it in Claude's settings. You can also reconnect later with **Read only** access if you only want to check balances.

### Does recording a settle-up move money?

No. Settle-ups in SplitPro only record that a payment already happened.

### What if I only want my current balances?

Use the built-in importer instead. It brings over your groups and current balances without setting up Claude. See [how to move from Splitwise to SplitPro](/blog/move-from-splitwise-to-splitpro).
