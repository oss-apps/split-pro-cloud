---
title: How to move your Splitwise history to SplitPro with Claude
description: Export one group at a time, ask Claude to add each expense with its original date and split, then check the balances against Splitwise.
date: 2026-12-17
author: KM Koushik
tags: Splitwise, Guides
---

If you settled up after a trip, your balance is zero. You might still want to look up what the apartment cost or who paid for the taxi.

SplitPro's [built-in Splitwise import](/blog/move-from-splitwise-to-splitpro) brings over groups, members and friends with outstanding balances. It carries over your overall balance with each friend, but leaves out past expenses. To keep those, you can give Claude a spreadsheet and use SplitPro's MCP connector to add each bill and payment. People have moved years of history this way.

**Don't import the same debt twice.** If you import a €50 balance and then add the bills that explain it, you could end up owing €100.

## Step 1: Export one group from Splitwise

Ask everyone to pause new entries. Open the group in Splitwise and save a screenshot of **Balances**. You'll use it to check the import.

- **On the web**, click the gear in the top right and choose **Export as spreadsheet**.
- **On your phone**, scroll sideways to the end of the menu at the top and tap **Export**.

The CSV has a row for each expense or payment, with the date, description, category, cost, currency and a column for each person. You can also export a friendship this way. For bills outside groups, add the friend in SplitPro and ask Claude to record just those rows without a group. Leave out anything you already imported with a group.

For a full account export, contact Splitwise support. Some accounts also have **Download JSON backup** under **Your account › Advanced features** on the web. This file includes groups, members, friends and balances across your account.

## Step 2: Set up the group and connect Claude

Create an empty group in SplitPro. Use **Add members** to add everyone in the spreadsheet, including anyone who has since moved out or settled up. Everyone on a bill must already be in the group.

Alternatively, use the built-in import with a JSON backup to create the groups for you. **Untick all the friends with balances** before you tap **Import**.

1. In Claude, open **Settings › Connectors** and choose **Add custom connector**. If you see a menu under **Add**, choose **Custom › Web**.
2. Name it **SplitPro** and paste `https://mcp.splitpro.app` as the server URL.
3. Choose **Add**, then **Connect** if prompted. Sign in to SplitPro, select **Read and write** for the import and click **Allow**.

See the [Claude setup guide](/docs/connect/claude) for help. [ChatGPT](/docs/connect/chatgpt) and [other assistants](/docs/connect) work too if they support custom MCP connectors with write access.

## Step 3: Check who paid

The number under each name is **what they paid minus their share**. Say Priya paid €38.50 for a taxi. Her column shows +€29.25 because her own share was €9.25. Claude should enter the full €38.50 as the cost, with Priya as the payer.

If several people paid, the CSV alone may not tell you how much each paid. Check the original bill in Splitwise and give Claude each person's contribution and share. Ask Claude to check whether multiple payers are enabled. If not, record a separate expense for each payer's portion.

## Step 4: Give Claude the CSV

Start a chat with SplitPro enabled. Attach the CSV and the balances screenshot. Replace the names in this prompt:

> Import this Splitwise CSV into my SplitPro group “Porto weekend”. I'm Riley. Maya is Maya Chen, Leo is Leo Martins and Priya is Priya Nair.
>
> Preview the first three rows and wait for my OK. Keep dates, descriptions, currencies, amounts, payers and shares exact. Use exact amounts for uneven splits. Record repayments as settle-ups on their original dates. Ignore summary rows. Ask me about unclear entries instead of guessing.
>
> After I approve, import in batches of 20. Track which rows you save. At the end, read back the group expenses and compare each person's balance by currency with my screenshot. List any differences or skipped rows.

Check the preview against Splitwise before you approve. The connector allows [30 writes per minute, 500 per hour and 2,000 per day](/docs/guides/rate-limits) per account. A few hundred expenses fit within the hourly limit but can take a while. If Claude stops, ask it to check what it saved and resume with the first missing row.

## Step 5: Check the result

Open the group in SplitPro. Check the oldest and newest dates, then pick an uneven split. In this example, Riley owes €10 for the November 27 taxi. Across all four bills, the group owes Riley €262.90.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="/images/blog/porto-weekend-dark.webp">
  <img src="/images/blog/porto-weekend.webp" width="520" height="802" loading="lazy" alt="Porto weekend in SplitPro, with four expenses from November 27 to 29 and a balance of EUR 262.90 owed to Riley.">
</picture>

Compare each person's net balance in each currency. [Simplifying debts](/blog/simplify-debts-explained) can change who pays whom without changing those totals.

- **Off by a cent?** Check a bill split three ways. Edit the shares to match who got the extra cent in Splitwise.
- **Off by more?** Look for a missing payment, a duplicate bill or a skipped row. Fix that entry and compare again.

Repeat for each group. When you're done, you can disconnect Claude in SplitPro under **Account › API & AI › Connected apps**.
