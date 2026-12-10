---
title: Why I built an open source Splitwise alternative
description: Why SplitPro exists, and why an app for tracking shared expenses should be open source.
date: 2024/3/17
author: KM Koushik
tags: Story
---

Splitwise is a good product. I used it for years to split rent and trip expenses with friends. Then it added a daily cap on how many expenses free accounts can log.

When you split costs on a trip, adding an expense is the whole point of the app. Hitting a daily limit in the middle of a vacation pushes people back to notes and spreadsheets.

## Why open source matters here

Any closed-source expense app can lock down its core features once your group depends on it. Switching a whole household or friend group is painful, so people feel stuck.

An open source app under the MIT license changes that balance. Anyone can inspect the code, contribute fixes, or host their own copy on their own server. Your group is never trapped in one hosted service.

## What SplitPro does

SplitPro is free to use at [splitpro.app](https://splitpro.app), with native apps on the App Store and Google Play. Here is what it covers today:

- Add expenses with a friend directly or inside a group.
- Track overall balances across all your groups and friends.
- Split equally, by percentage, by shares, by exact amounts, or with adjustments.
- Record expenses in 119 currencies, with balances kept per currency.
- Set recurring expenses for rent and regular bills (daily, weekly, monthly, month-end, or yearly).
- Configure a default split per group so new expenses start prefilled.
- Attach receipt photos up to 5 MB.
- Get push notifications on iPhone, Android, and the web when expenses change.
- Settle up inside a group or across your full balance with a friend.
- Import friends (with balances) and groups from a Splitwise JSON backup.
- Split a one-off trip with no account using [quick split](/split).

## How to help

Use SplitPro, share it with your friends, and send feedback from the Account page when something feels rough. If you want to contribute code or run your own instance, the repository is on [GitHub](https://github.com/oss-apps/split-pro).
