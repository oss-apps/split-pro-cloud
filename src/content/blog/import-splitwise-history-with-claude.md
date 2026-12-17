---
title: How to move your Splitwise expense history to SplitPro with Claude
description: Move your groups, friends, past expenses, splits, and settle-ups from Splitwise into SplitPro by connecting Claude and uploading your Splitwise exports.
date: 2026-12-17
author: KM Koushik
tags: Splitwise, Guides
---

SplitPro's built-in [Splitwise importer](/blog/move-from-splitwise-to-splitpro) brings over your groups and current balances. If you want your past expenses and settle-ups in SplitPro too, connect Claude and let it move your Splitwise exports for you.

## 1. Export from Splitwise

Export each group or friendship as a spreadsheet (CSV):

- **Web:** open the group or friendship, click the settings icon, and click **Export as spreadsheet**.
- **Mobile:** open the group or friendship, scroll right in the top header menu, and tap **Export**.

Splitwise Pro accounts can also download a full **JSON backup** on the web (**Your account > Advanced features > Download JSON backup**). Free accounts can email Splitwise support to ask for one.

## 2. Connect SplitPro to Claude

1. In Claude, open **Settings > Connectors** and choose **Add custom connector**.
2. Name it **SplitPro** and paste https://mcp.splitpro.app.
3. Choose **Add**, then **Connect**, and sign in to SplitPro with **Read and write** access.

See the [Claude setup guide](/docs/connect/claude) if you need help.

## 3. Run the prompt

Start a chat in Claude, attach one Splitwise export file, and send:

> Import this Splitwise export into SplitPro. Create the group and add any missing friends or members first (ask me for any email addresses not in the file), then preview the first 3 rows for me. Once I confirm, skip any "Total balance" row, keep original dates and currencies, record payments as settle-ups, and ask me if any row is unclear. When done, check the final SplitPro balances against the file.

Repeat for each file, and compare your final balances in SplitPro against Splitwise.
