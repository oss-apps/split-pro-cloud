---
title: A need for an open source Splitwise alternative
description: Why SplitPro exists, and why the app you use to split expenses should be open source.
date: 2024/3/17
updated: 2027-01-01
author: KM Koushik
tags: Story
---

_Written in March 2024, with small corrections since. For what the app can do today, see [the January 2027 update](#update-january-2027)._

Splitwise doesn't need an introduction. It's a popular app for managing shared expenses. It's advertised as a free tool but they slowly started charging money for very basic features like adding more than [4 expenses in a day](https://kb.splitwise.com/pro/what-is-splitwise-pro).

Don't get me wrong, I'm fine with products charging money. After all, splitwise is a very good product and lot's of effort has been put on the product. But the problem is locking you after you've used the product for a long time and charge for features that doesn't convert to the value they provide.

I will happily pay for the pro features, but this really frustrates me.

## Okay, what now?

Creating an open source alternative is very important now. Any closed source alternative might do the same and I don't have any reason to believe otherwise. This will force us to create a better product and makes it hard to be evil. After all we will have an option to host the solution ourselves.

Splitpro is designed to be an drop in open source replacement for Splitwise with all the important features. And completely free to use.

- ➕ Add expenses with an individual or groups.
- 👥 Overall balances across the groups.
- 💵 Multiple currency support
- 📄 Upload expense bills
- 📱 iPhone and Android apps, plus a web app
- ✂️ Split expenses unequally (share, percentage, exact amounts)
- 🔔 Push notification
- ✅ Settle up expenses
- 📲 Import data from Splitwise

## Will you make it paid?

Any existing features will not be paid. But I have plans to introduce paid features which are not core for this product. This is mainly to fund this project.

## How are you running it for free?

I working on a full time job and this is my side project. Even with very high usage, SplitPro won't cost more than $100 a month. I currently can afford this. As I said earlier I will add some paid pro features / open up donations to fund the project.

## How can I help?

Very simple! Use the product, share it with your friends and give feedback. If you want to contribute, head to our [github](https://github.com/oss-apps/split-pro) repo and open a PR.

## Update: January 2027

Adding expenses in SplitPro is still free, with no daily limit. Here is more of what it has today:

- **iPhone and Android apps.** Get SplitPro from the [App Store](https://apps.apple.com/app/id6829118222) or [Google Play](https://play.google.com/store/apps/details?id=app.splitpro). Your friends don't need to download anything, because the web app works in any browser.
- **Quick Split.** [Split one trip or dinner](/split) without an account. Add names and expenses, then share one link.
- **Recurring expenses.** Set rent or a subscription to repeat, and SplitPro adds it each time.
- **Multiple payers.** When several people paid for something, enter what each of them put in.
- **Receipts, notes and photos.** Attach a receipt photo to an expense. On the web, you can also add notes to an expense and use your own photo for a group or your profile.
- **Claude and ChatGPT.** [Connect an AI assistant](/docs/connect) over MCP, then ask it to add an expense or tell you who owes you. ChatGPT only allows this on some plans.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="/images/brand/devices-dark.webp" />
  <img src="/images/brand/devices-light.webp" alt="SplitPro in a desktop browser and on a phone" width="2640" height="1560" loading="lazy" />
</picture>

Some things are still missing. SplitPro needs an internet connection, does not convert between currencies, and only simplifies debts in Quick Split, not in groups yet. Our [list of Splitwise alternatives](/blog/splitwise-alternatives) shows where other apps do better.

If you are coming from Splitwise, the built-in import brings over your friends, groups and current balances. To bring past expenses too, [use Claude with your Splitwise exports](/blog/import-splitwise-history-with-claude).
