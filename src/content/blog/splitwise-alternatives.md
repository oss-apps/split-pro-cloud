---
title: Splitwise alternatives without a daily expense limit
description: Splitwise's free plan caps free accounts at 4 expenses a day. Here is what to look for in a replacement and the main options available.
date: 2026-10-10
updated: 2026-12-10
author: KM Koushik
tags: Splitwise, Guides
---

Splitwise's help center states that free accounts can add up to 4 expenses per day. Once you hit that cap, you wait for it to reset, ask someone else in the group to log the bill, or upgrade to Pro.

Four entries a day works for a quiet week at home, then breaks down on day one of a trip. Breakfast, train tickets, lunch, museum tickets, and dinner already put you over the limit. People fall back to notes or batch entries at night, and bills get forgotten.

Here is what matters when picking a replacement, followed by the main options.

## What to look for

**No daily expense cap.** Recording an expense is the core job of the app. A daily limit breaks the habit of logging costs while you still remember them.

**Uneven splits.** Real bills are rarely even. Look for exact amounts, percentages, or shares, plus a quick way to exclude someone who did not join an activity.

**Multiple currencies.** On an international trip, expenses should keep the currency you paid in instead of mixing euros and dollars into one number.

**Browser access.** Every group has someone who will not install another app. A working web app avoids that friction while phone apps cover everyone else.

**Data export.** You should be able to download your records cleanly if you ever leave.

**Open source code.** Any closed-source app can change its free limits later. Open source software lets you inspect the code or run your own copy.

## The options

### SplitPro

[SplitPro](https://splitpro.app) is our app, so read this section accordingly. It is free, open source under the MIT license, and has no daily cap on expenses.

- Groups and one-to-one balances under one account.
- Equal, percentage, shares, exact amount, and adjustment splits.
- 119 currencies, with balances kept per currency.
- Recurring expenses, default group splits, receipt photos (up to 5 MB), and push notifications.
- Apps for iPhone and Android, plus the web app at splitpro.app, or [self-host it from GitHub](https://github.com/oss-apps/split-pro).
- Imports friends (with balances) and groups from a Splitwise JSON backup.

Limitations to know upfront: SplitPro requires an internet connection (no offline entry), does not simplify debts inside regular groups yet (only in [quick split](/split)), and its Splitwise importer brings over overall friend balances and group memberships rather than past transactions.

### Spliit

Spliit is an open source web app that works without accounts. You create a group, share the URL, and anyone with the link adds expenses. It works well for a one-off trip, though there is no personal account combining balances across multiple groups.

### Tricount and Settle Up

Both are established mobile expense apps with free tiers. Tricount (owned by bunq) has no daily limit, works offline, and converts trip currencies, though it is mobile-only and does not offer recurring expenses. Settle Up supports offline entry, multiple payers, and currency conversion on its free tier, while receipt photos, categories, recurring bills, and charts require Premium. See our detailed comparisons: [SplitPro vs Tricount](/blog/splitpro-vs-tricount) and [SplitPro vs Settle Up](/blog/splitpro-vs-settle-up).

### A shared spreadsheet

A shared Google Sheet costs nothing and has no limits. It works fine for two people splitting rent, and turns tedious with six people on a trip once splits are uneven or currencies mix.

## Quick comparison

| Feature            | SplitPro                              | Spliit    | Spreadsheet     |
| ------------------ | ------------------------------------- | --------- | --------------- |
| Expenses per day   | Unlimited                             | Unlimited | Unlimited       |
| Account needed     | Free account (quick split needs none) | No        | Google account  |
| Uneven splits      | Yes                                   | Yes       | Manual formulas |
| Works in a browser | Yes                                   | Yes       | Yes             |
| Open source        | Yes                                   | Yes       | No              |

## Switching without losing track

Move between trips rather than halfway through one:

1. **Settle what you can** in Splitwise so you carry over smaller balances.
2. **Export each group as a spreadsheet** from Splitwise to keep a record of past transactions.
3. **Import or recreate your groups** in the new app and send your group the link.

See [how to move from Splitwise to SplitPro](/blog/move-from-splitwise-to-splitpro) for the exact import steps. If you only need to settle one trip with no sign-up, use [quick split](/split).
