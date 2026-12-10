---
title: How simplify debts works, explained with an example
description: Why a group of n people never needs more than n - 1 payments to settle up, how the calculation works step by step, and its main trade-off.
date: 2026-10-10
author: KM Koushik
tags: How it works
---

After a group trip with 30 expenses, you might expect dozens of bank transfers to settle up. In practice, any group can settle every debt in **at most one payment fewer than the number of people**, regardless of how many expenses were logged. Four people never need more than three payments.

Expense apps call this "simplify debts" or "minimize payments". Here is how the math works.

## Step 1: Collapse everything into one balance per person

Stop looking at individual receipts and focus only on each person's net position.

For every person in the group, total two numbers:

- **Paid**: everything they paid out of pocket.
- **Share**: their portion of every expense they joined.

Their **balance** is paid minus share. A positive balance means the group owes them money. A negative balance means they owe the group.

Take a weekend trip with four friends:

- Alex paid **$480.00** for the cabin, split four ways ($120.00 each).
- Priya paid **$126.40** for groceries, split four ways ($31.60 each).
- Jordan paid **$72.00** for gas, split among Alex, Jordan, and Sam ($24.00 each; Priya drove separately).
- Sam paid **$186.00** for dinner, split four ways ($46.50 each).

| Person | Paid    | Share   | Balance      |
| ------ | ------- | ------- | ------------ |
| Alex   | $480.00 | $222.10 | **+$257.90** |
| Priya  | $126.40 | $198.10 | **-$71.70**  |
| Jordan | $72.00  | $222.10 | **-$150.10** |
| Sam    | $186.00 | $222.10 | **-$36.10**  |

Balances always sum to zero: every dollar owed to one person is owed by someone else.

## Step 2: Match the largest debtor with the largest creditor

Now ignore the receipts and clear the balances with a simple greedy loop:

1. Pick the person who **owes the most** and the person who **is owed the most**.
2. The debtor pays the creditor the smaller of the two amounts, settling at least one of them.
3. Repeat until every balance is zero.

Using the table above, Alex is owed $257.90 and Jordan owes the most ($150.10):

1. **Jordan pays Alex $150.10.** Jordan is settled. Alex is owed $107.80.
2. **Priya pays Alex $71.70.** Priya is settled. Alex is owed $36.10.
3. **Sam pays Alex $36.10.** Everyone is settled.

That takes three transfers instead of the 11 separate payments you would make if everyone repaid each receipt directly.

## Why it never takes more than n - 1 payments

Each transfer in step 2 brings at least one person's balance to zero. In a group of four, three transfers leave at most one person unsettled. Because all balances add up to zero, that last person must already be at zero too. Four people take at most three payments; six people take at most five.

## The trade-off: paying someone you never split with

Simplifying debts can ask you to pay someone who never covered anything for you. If Priya owed Sam for coffee and Sam owed Alex for the cabin, the simplified plan may have Priya pay Alex directly and leave Sam out.

Every dollar still adds up identically, and nobody pays a cent extra. Still, sending money to someone you did not directly owe can confuse people unless you share the balance table alongside the payment list.

## Is the greedy method always the true minimum?

Usually, not always. Finding the strict minimum number of transfers requires finding subsets of people whose balances cancel out to zero exactly, which is NP-hard as group size grows. Matching the biggest debtor and creditor is fast, easy to check by hand, and produces the minimum or within one payment of it for normal group trips.

## Try it yourself

SplitPro's [quick split](/split) uses this exact algorithm in your browser with no account required. Add names and expenses, untick anyone who skipped an expense, and share the link to see the balances and suggested payments.

Note: ongoing groups in a SplitPro account currently track per-person balances rather than running automatic debt simplification. If you want a running balance across trips and shared homes, [sign in to SplitPro](/auth/signin) for free.
