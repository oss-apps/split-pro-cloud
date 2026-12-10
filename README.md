<p align="center" style="margin-top: 12px">
  <a href="https://splitpro.app">
  <img width="100px"  style="border-radius: 50%;" src="https://splitpro.app/logo_circle.png" alt="SplitPro Logo">
  </a>

  <h1 align="center">SplitPro</h1>
  <h2 align="center">Free, open source expense splitting</h2>

<p align="center">
    <a href="https://splitpro.app"><strong>Open splitpro.app »</strong></a>
    <br />
    <br />
  </p>
</p>

> [!IMPORTANT]
> This repository is for the hosted app at [splitpro.app](https://splitpro.app). Report issues with splitpro.app here.
>
> To self-host SplitPro on your own server, use [oss-apps/split-pro](https://github.com/oss-apps/split-pro).

## About

[splitpro.app](https://splitpro.app) is the hosted version of SplitPro, an open source app for splitting shared expenses with friends and groups. There is no server to set up and no daily limit on expenses.

## Getting started

1. Open [splitpro.app](https://splitpro.app), or download the app from the [App Store](https://apps.apple.com/app/id6829118222) or [Google Play](https://play.google.com/store/apps/details?id=app.splitpro).
2. Sign in with Google or email (and Sign in with Apple on iPhone).
3. Add a friend by email or create a group, then log your first expense.

## Features

- Split expenses directly with a friend or inside a group.
- Split methods: equal, percentage, shares, exact amounts, and adjustments.
- Default split per group so new expenses start prefilled.
- 119 currencies, with balances tracked per currency.
- Recurring expenses: daily, weekly, monthly, last day of the month, or yearly.
- Categories, custom dates, expense search, and receipt photo uploads (up to 5 MB).
- Group invite links, group statistics, and group archiving once settled.
- Activity feed across all your groups and friends.
- Push notifications on iPhone, Android, and the web when expenses change.
- Import friends (with balances) and groups from a Splitwise JSON backup.
- No-account quick splits with simplified payments at [splitpro.app/split](https://splitpro.app/split).
- Export expenses with any friend as CSV, or download a JSON summary of your friends, groups, and balances.

## Screenshots

![SplitPro banner](public/og_banner.png)

![Desktop balances view](public/Desktop.webp)

![Mobile balances view](public/hero.webp)

## Using splitpro.app

### Groups

Create a group for a trip or shared home, share the invite link, and anyone who joins can add expenses. Set a default currency and default split for the group, view group totals, record settlements, and archive the group once everyone is settled up.

### Friends

You do not need a group to split with one person. Add a friend by email and log expenses directly. Their net balance shows up on your **Balances** page, and they see it as soon as they sign in with that email.

### Apps

SplitPro is available on the [App Store](https://apps.apple.com/app/id6829118222), [Google Play](https://play.google.com/store/apps/details?id=app.splitpro), and in any browser at [splitpro.app](https://splitpro.app).

### Moving from Splitwise

Open **Account** and choose **Import from Splitwise** to upload a Splitwise JSON backup. This imports friends who have a balance with you (along with their balances per currency) and your groups with their members. Individual past expenses are not imported.

### Your data

Export expenses with any friend as CSV from that friend's page, or download a JSON file of your friends, groups, and current balances from **Account**. You can also delete your account from **Account**. See the [privacy policy](https://splitpro.app/privacy) and [terms](https://splitpro.app/terms).

## Reporting issues

- **Bug on splitpro.app:** [Open an issue here](https://github.com/oss-apps/split-pro-cloud/issues/new/choose). Include your device, app or browser version, and steps to reproduce. Do not post private personal or expense details.
- **Self-hosted SplitPro:** Use [oss-apps/split-pro](https://github.com/oss-apps/split-pro).

## Why

SplitPro exists because logging shared expenses with friends should not hit a daily cap. Keeping it open source under the MIT license means anyone can inspect the code or run their own server if they want to.

## FAQ

### Is splitpro.app free?

Yes. Adding expenses, creating groups, recurring bills, receipt photos, and settling up are all free, with no daily cap.

### How precise are the numbers?

All amounts are stored as whole numbers in minor units (such as cents), never floating point, so balances do not drift from rounding errors.

### Can I host SplitPro myself?

Yes. Self-hosted SplitPro is maintained at [oss-apps/split-pro](https://github.com/oss-apps/split-pro) with Docker images and setup instructions.

## Tech stack

- [Next.js](https://nextjs.org/)
- [Tailwind CSS](https://tailwindcss.com/)
- [tRPC](https://trpc.io/)
- [shadcn/ui](https://ui.shadcn.com/)
- [Prisma](https://www.prisma.io/)
- [PostgreSQL](https://www.postgresql.org/)
- [NextAuth.js](https://next-auth.js.org/)

## Contributing

Contributions to splitpro.app are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

### Prerequisites

- Node.js 22.x
- PostgreSQL
- pnpm

### Install dependencies

```bash
corepack enable
pnpm i
```

### Set up the environment

- Copy `.env.example` to `.env`.
- Configure Google OAuth ([NextAuth Google provider](https://next-auth.js.org/providers/google)) or an SMTP email provider.
- Log in to the MinIO console with user `splitpro` and password `password`, [create access keys](http://localhost:9001/access-keys/new-account), and add the R2 environment variables to `.env`.

### Run the app

```bash
pnpm d
```

## Sponsors

Thank you to our sponsors.

### Our sponsors

<a href="https://hekuta.net/en" target="_blank">
  <img src="https://avatars.githubusercontent.com/u/70084358?v=4" alt="hekuta" style="width:60px;height:60px;">
</a>

## Star history

[![Star History Chart](https://api.star-history.com/svg?repos=oss-apps/split-pro&type=Date)](https://star-history.com/#oss-apps/split-pro&Date)
