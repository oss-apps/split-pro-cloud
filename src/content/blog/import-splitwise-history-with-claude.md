---
title: How to move your Splitwise expense history to SplitPro with Claude
description: Bring past expenses, dates, splits, and settle-ups from Splitwise into SplitPro by connecting Claude and uploading your Splitwise exports.
date: 2026-12-17
author: KM Koushik
tags: Splitwise, Guides
---

SplitPro's built-in [Splitwise importer](/blog/move-from-splitwise-to-splitpro) brings over your groups and current balances, not individual past expenses. If you only need your balances going forward, use that.

If you want your past expenses, dates, splits, and settle-ups in SplitPro too, connect Claude to SplitPro and let it import your Splitwise exports for you.

## Step 1: Export your data from Splitwise

Export each group or friendship you want to keep as a spreadsheet (CSV):

- **On the web:** open the group or friendship, click the settings icon, and click **Export as spreadsheet**.
- **On mobile:** open the group or friendship, scroll right in the top header menu, and tap **Export**.

Splitwise Pro accounts can also download a full account backup in JSON on the web (**Your account > Advanced features > Download JSON backup**). Free accounts can email Splitwise support to ask for one.

## Step 2: Set up your friends and groups in SplitPro

Claude can add or edit expenses and record settle-ups, but it cannot create groups or add new friends. Everyone in an expense must already be in SplitPro, and everyone in a group expense must already be in that group.

Create your groups and add friends by email at [splitpro.app](https://splitpro.app). Friends do not need to sign in first; their expenses and balances will be waiting when they do.

If you have a Splitwise JSON backup, you can open **Account > Import from Splitwise**, **untick all friends** so no starting balances are added, and import only your groups. Do not import starting balances and also replay past expenses for the same friends, or those balances will be counted twice.

## Step 3: Connect Claude to SplitPro

1. In Claude, open **Settings > Connectors** and choose **Add custom connector**.
2. Name it **SplitPro** and paste https://mcp.splitpro.app.
3. Choose **Add**, then **Connect**, and sign in to SplitPro with **Read and write** access.

See the [Claude setup guide](/docs/connect/claude) for details, or [Claude Code](/docs/connect/claude-code) if you prefer working from a folder of files in your terminal.

## Step 4: Import one file at a time

Start with one small group or friendship. Attach the file in a Claude chat and send a prompt like this:

> Import this Splitwise export into my SplitPro group "[Group name]". First match every name to a SplitPro member and preview the first 3 rows for me. Once I confirm, skip any "Total balance" row, keep original dates and currencies, record payments as settle-ups, and ask me about any spreadsheet row where more than one person has a positive number. When done, check the final SplitPro balances against the file.

For one-to-one expenses outside a group, name your friend instead of a group. Check the final balances against Splitwise before moving to the next file. If anything is off, ask Claude to fix or delete the entry.

## Good to know

- **Large histories:** SplitPro allows up to 30 changes a minute, 500 an hour, and 2,000 a day (see [rate limits](/docs/guides/rate-limits)). For hundreds of rows, import in batches and ask Claude to continue after the limit resets.
- **Multiple payers in spreadsheets:** SplitPro supports multiple payers on one expense, but Splitwise spreadsheets only show each person's net balance change per row. Confirm who paid what on any multi-payer rows Claude flags.
- **What stays behind:** Receipt photos, comments, repeating schedules (set active ones up again in SplitPro), and currency conversions (SplitPro keeps each balance in its original currency).
- **Notifications:** Adding expenses sends normal notifications, so give friends who already use SplitPro a quick heads-up.
- **Disconnecting later:** Remove Claude anytime in SplitPro under **Account > API & AI**, or reconnect with **Read only** access.
