---
title: Splitwise alternatives without a daily expense limit
description: Splitwise's free plan caps free accounts at 4 expenses a day. Here is what to look for in a replacement and the main options available.
date: 2026-10-10
updated: 2027-01-01
author: KM Koushik
tags: Splitwise, Guides
---

_Last updated January 1, 2027, using each app's own website, help center and store listings. SplitPro is our app._

[Splitwise's help center](https://kb.splitwise.com/pro/what-is-splitwise-pro) states that free accounts can add up to 4 expenses per day. Once you hit that cap, you wait for it to reset, ask someone else in the group to log the bill, or upgrade to Pro.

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
- Recurring expenses, multiple payers on one expense, default group splits, receipt photos (up to 5 MB), and push notifications.
- Expense notes and your own group and profile photos.
- Native apps for [iPhone](https://apps.apple.com/app/id6829118222) and [Android](https://play.google.com/store/apps/details?id=app.splitpro), plus the web app at splitpro.app, or [self-host it from GitHub](https://github.com/oss-apps/split-pro).
- [Quick Split](/split) for a single trip or dinner, with no account.
- A [REST API](/docs) and an [MCP server](/docs/connect) for Claude, ChatGPT (some plans only), and other AI assistants.
- Imports friends (with balances) and groups from a Splitwise JSON backup. Past expenses can be moved [with Claude](/blog/import-splitwise-history-with-claude).

Limitations to know upfront: SplitPro requires an internet connection (no offline entry), does not simplify debts inside regular groups yet (only in Quick Split), does not convert currencies, and needs an account for ongoing groups. Its built-in Splitwise importer brings over overall friend balances and group memberships rather than past transactions.

### Spliit

[Spliit](https://spliit.app) is a free, open source web app, with an iPhone app too. It works without accounts: you create a group, share the link, and anyone with the link adds expenses. It also scans receipts, converts currencies, and works out the fewest payments to settle.

If you want an ongoing group where nobody signs up, it is a better choice than SplitPro. The tradeoff is that there is no personal account combining balances across groups.

### Kittysplit

[Kittysplit](https://www.kittysplit.com/en/) also works from a shared link, in the browser or its iPhone and Android apps. Accounts are optional. A free group has unlimited expenses for up to 9 people and works out the fewest payments to settle.

Larger groups, multiple currencies, and receipt photos need a [one-time upgrade per group](https://www.kittysplit.com/en/pricing), which covers everyone in it. Like Spliit, it is a better choice than SplitPro for an ongoing group without accounts.

### Tricount and Settle Up

Both are established mobile expense apps you can use for free. Tricount (owned by bunq) has no daily limit, works offline, and converts trip currencies, though it is mobile-only and does not offer recurring expenses. Settle Up supports offline entry, multiple payers, and currency conversion on its free tier, while receipt photos, categories, recurring bills, and charts require Premium. See our detailed comparisons: [SplitPro vs Tricount](/blog/splitpro-vs-tricount) and [SplitPro vs Settle Up](/blog/splitpro-vs-settle-up).

### A shared spreadsheet

A shared Google Sheet costs nothing and has no limits. It works fine for two people splitting rent, and turns tedious with six people on a trip once splits are uneven or currencies mix.

## Feature comparison

"Not listed" means we could not find the feature on that app's own pages. It may still exist. On a small screen, scroll the table sideways to see all five apps.

<div role="region" aria-label="Feature comparison" tabindex="0" style="overflow-x: auto">
<div style="min-width: 48rem">

| Feature                           | Splitwise                                                      | SplitPro                               | Tricount                  | Spliit                    | Kittysplit                                      |
| --------------------------------- | -------------------------------------------------------------- | -------------------------------------- | ------------------------- | ------------------------- | ----------------------------------------------- |
| Price                             | Free, with paid Pro                                            | Free                                   | Free                      | Free                      | Free up to 9 people; one-time upgrade per group |
| Expenses per day                  | 4 on free, unlimited on Pro                                    | Unlimited                              | Unlimited                 | Unlimited                 | Unlimited                                       |
| Ongoing groups without an account | No                                                             | No, only a one-off Quick Split         | Yes                       | Yes                       | Yes                                             |
| Uneven splits                     | Exact, percentage, shares, adjustments, itemized               | Exact, percentage, shares, adjustments | Exact, percentage, shares | Exact, percentage, shares | Exact, percentage, shares                       |
| Simplified debts in groups        | Yes                                                            | Not yet, only in Quick Split           | Yes                       | Yes                       | Yes                                             |
| Multiple payers on one expense    | Yes                                                            | Yes                                    | Not listed                | Not listed                | Not listed                                      |
| Recurring expenses                | Yes                                                            | Yes                                    | No                        | Yes, in beta on the web   | Not listed                                      |
| Receipt photos                    | Yes, with scanning (Pro, or free with Itemize where available) | Yes, no scanning                       | Yes                       | Yes, with scanning        | Paid upgrade                                    |
| Multiple currencies               | Yes; conversion is Pro                                         | Yes, no conversion                     | Yes, with conversion      | Yes, with conversion      | Paid upgrade, with conversion                   |
| Offline entry                     | Yes                                                            | No                                     | Yes                       | Not listed                | Not listed                                      |
| Platforms                         | iPhone, Android, web                                           | iPhone, Android, web                   | iPhone, Android           | iPhone, web               | iPhone, Android, web                            |
| Open source                       | No                                                             | Yes                                    | No                        | Yes                       | Not listed                                      |

</div>
</div>

## Switching without losing track

Move between trips rather than halfway through one:

1. **Settle what you can** in Splitwise so you carry over smaller balances.
2. **Export each group as a spreadsheet** from Splitwise to keep a record of past transactions.
3. **Import or recreate your groups** in the new app and send your group the link.

See [how to move from Splitwise to SplitPro](/blog/move-from-splitwise-to-splitpro) for the exact import steps. If you only need to settle one trip with no sign-up, use [quick split](/split).
