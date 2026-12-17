---
title: How to move your Splitwise history to SplitPro with Claude
description: The prompt I'd use to bring past expenses and payments into SplitPro, including trips you settled up long ago.
date: 2026-12-17
author: KM Koushik
tags: Splitwise, Guides
---

You can move your full Splitwise history into SplitPro with a CSV export, Claude and SplitPro's MCP connector. You get every bill with its original date, payer and split, even in groups where the balance is zero. People have moved years of expenses this way in an afternoon.

I'd do it one group at a time. Export the group from Splitwise as a spreadsheet (CSV) and create an empty group in SplitPro with the same members. The expenses will rebuild your balances, so importing those separately would count the same debt twice. Connect `https://mcp.splitpro.app` to Claude with read and write access and give it the CSV.

Claude works out the payer and each person's share from the cost and the net amounts under people's names. Take the taxi in this Porto trip. Priya paid €38.50 and her share was €9.25, so the CSV shows +€29.25 under her name. The bill in SplitPro should still say Priya paid €38.50.

If several people paid, the net amounts alone may not tell you how much each contributed. Give Claude those figures from the original bill and it can record one expense with multiple payers.

Here's the prompt I'd use with the CSV and a screenshot of the group's Splitwise balances:

> Import this Splitwise CSV into my SplitPro group “Porto weekend”. I'm Riley. Match Maya, Leo and Priya to Maya Chen, Leo Martins and Priya Nair.
>
> Keep the original dates, descriptions, currencies, amounts, payers and exact shares. Record repayments as settle-ups. Skip summary rows and ask me about anything unclear. Compare the final balances by person and currency with my screenshot and flag any differences.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="/images/blog/porto-weekend-dark.webp">
  <img src="/images/blog/porto-weekend.webp" width="520" height="802" loading="lazy" alt="Porto weekend in SplitPro, with four expenses from November 27 to 29 and a balance of EUR 262.90 owed to Riley.">
</picture>

I'd compare each person's net balance in each currency. In Porto, Riley owes €10 for the taxi, but the group owes Riley €262.90 across all four bills. A cent off on a three-way split usually comes down to rounding. Check who got the extra cent in Splitwise and match those shares. The connector allows 500 writes an hour, so a few hundred expenses fit comfortably.

If you only need balances, the [built-in Splitwise import](/blog/move-from-splitwise-to-splitpro) is quicker. For the full history, here's [how to connect Claude](/docs/connect/claude).
