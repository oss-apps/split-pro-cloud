---
title: How to move your whole Splitwise history to SplitPro with Claude
description: One prompt for every group, every trip you settled up years ago and all the bills you split with friends outside groups.
date: 2026-12-17
author: KM Koushik
tags: Splitwise, Guides
---

SplitPro's built-in import sets up all your Splitwise groups and their members in one go. Give Claude the expense history for the whole account and it fills in every bill and payment, including the ones outside groups. People have moved years of expenses this way in an afternoon.

Start with your Splitwise JSON backup. On the web, look under **Your account › Advanced features › Download JSON backup**. If that option is missing, request a full account export from Splitwise support.

In SplitPro, open [Import from Splitwise](/blog/move-from-splitwise-to-splitpro) under **Account** and load the JSON. Leave all groups selected and untick every friend with an outstanding balance. This creates the groups with their members and zero balances. Importing both the balances and the bills counts the same debt twice.

Friends you only split with outside groups need to be in SplitPro too: add them by email with the add-friend button on **Balances**. Claude works with existing groups and friends. It doesn't create them.

Check the backup for individual bills and payments. If it lists the full history with dates, payers and shares, that's the only file Claude needs. Otherwise, use **Export as spreadsheet** in Splitwise for every group and every friend you split bills with outside groups. Keep the group or friend's name in each CSV filename.

[Connect Claude to SplitPro](/docs/connect/claude) at `https://mcp.splitpro.app` with read and write access. Attach the JSON backup and all the CSVs together. Use one prompt:

> Import my whole Splitwise history into SplitPro. Match files to groups and friends by name. Record bills outside groups directly with friends. Ask me only when a match, payer or split is unclear.
>
> Keep dates, descriptions, currencies, amounts, payers and shares exact. Record repayments as settle-ups. Skip summary rows and never count a transaction twice across files. Track which rows you save.
>
> Read back the saved entries and compare every person's balance in each currency with the Splitwise backup. Report differences and skipped rows.

The CSV shows what each person paid minus their share. In this Porto trip, Priya paid €38.50 for a taxi. Her share was €9.25, so her column says +€29.25. When several people paid, give Claude each contribution from the original bill. It records one expense with multiple payers.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="/images/blog/porto-weekend-dark.webp">
  <img src="/images/blog/porto-weekend.webp" width="520" height="802" loading="lazy" alt="Porto weekend in SplitPro, with four expenses from November 27 to 29 and a balance of EUR 262.90 owed to Riley.">
</picture>

The connector allows 500 writes an hour and 2,000 a day. Large accounts take hours or days. If Claude stops, ask it in the same chat to check the saved entries and pick up at the first missing row.

For a one-cent difference on a three-way split, match who got the extra cent in Splitwise. For larger differences, check for a missing repayment or a bill recorded twice.
