---
title: How to move your Splitwise expense history to SplitPro with Claude
description: Move your groups, friends, past expenses, splits, and settle-ups from Splitwise into SplitPro by connecting Claude and uploading your Splitwise exports.
date: 2026-12-17
author: KM Koushik
tags: Splitwise, Guides
---

SplitPro's built-in [Splitwise importer](/blog/move-from-splitwise-to-splitpro) brings over your groups and current balances, not individual past expenses. If you only need your balances going forward, use that.

If you want your whole history in SplitPro too, connect Claude to SplitPro. Claude can create your groups, add your friends, and import every past expense and settle-up from your Splitwise exports.

One rule before you start: do not import starting balances with the built-in importer and also ask Claude to replay past expenses for the same friends, or those balances will be counted twice.

## Step 1: Export your data from Splitwise

Export each group or friendship you want to keep as a spreadsheet (CSV):

- **On the web:** open the group or friendship, click the settings icon, and click **Export as spreadsheet**.
- **On mobile:** open the group or friendship, scroll right in the top header menu, and tap **Export**.

Splitwise Pro accounts can also download a full account backup in JSON on the web (**Your account > Advanced features > Download JSON backup**). Free accounts can email Splitwise support to ask for one.

## Step 2: Connect Claude to SplitPro

1. In Claude, open **Settings > Connectors** and choose **Add custom connector**.
2. Name it **SplitPro** and paste https://mcp.splitpro.app.
3. Choose **Add**, then **Connect**, and sign in to SplitPro with **Read and write** access.

See the [Claude setup guide](/docs/connect/claude) for details, or [Claude Code](/docs/connect/claude-code) if you prefer working from a folder of files in your terminal.

## Step 3: Let Claude move your history

Start with one small group or friendship at a time. Attach the file in a Claude chat and send a prompt like this:

> Import this Splitwise export into SplitPro. Create the group and add any missing friends or members first (ask me for any email addresses not in the file), then preview the first 3 rows for me. Once I confirm, skip any "Total balance" row, keep original dates and currencies, record payments as settle-ups, and ask me about any spreadsheet row where more than one person has a positive number. Check the final SplitPro balances against the file when done.

A JSON backup includes everyone's email addresses, while CSV spreadsheets only list names, so Claude will ask for emails for anyone not already in your SplitPro account. Adding someone by email does not send an invitation; their groups, expenses, and balances will be waiting once they sign in.

Compare the final balances in SplitPro against Splitwise before moving to the next file. If anything is off, ask Claude to edit or delete the entry.

## Good to know

- **Large histories:** SplitPro allows up to 30 changes a minute, 500 an hour, and 2,000 a day, plus 50 new people an hour and 200 a day (see [rate limits](/docs/guides/rate-limits)). For hundreds of rows, import in batches and ask Claude to continue after the limit resets.
- **Multiple payers in spreadsheets:** SplitPro supports multiple payers on one expense, but Splitwise spreadsheets only show each person's net balance change per row. Confirm who paid what on any multi-payer rows Claude flags.
- **What stays behind:** Receipt photos, comments, repeating schedules (set active ones up again in SplitPro), and currency conversions (SplitPro keeps each balance in its original currency).
- **Notifications:** Adding someone by email sends no invitation, but adding expenses sends normal notifications to friends who already use SplitPro with notifications on.
- **Disconnecting later:** Remove Claude anytime under **Account > API & AI** in SplitPro, or reconnect with **Read only** access.
