// Seeds the smoke test's database: the signed-in user, one friend and one group they share.
// Empties every table first (keeping the migration history and app metadata), so each platform's
// run starts from the same state, without earlier runs' sign-in rate limits.
// Runs from the repo root with the web app's Prisma client: node mobile/scripts/smoke/seed.mjs
// The friend shows up on the Balances tab once the test adds the first expense.
import { PrismaClient } from '@prisma/client';

import { SMOKE } from './config.mjs';

const KEEP = new Set(['_prisma_migrations', 'AppMetadata']);

const prisma = new PrismaClient();

const empty = async () => {
  const tables = await prisma.$queryRaw`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'`;
  const names = tables.map((t) => t.tablename).filter((name) => !KEEP.has(name));
  if (0 < names.length) {
    await prisma.$executeRawUnsafe(
      `TRUNCATE ${names.map((name) => `"public"."${name}"`).join(', ')} RESTART IDENTITY CASCADE`,
    );
  }
};

const seed = async () => {
  const me = await prisma.user.create({
    data: { name: SMOKE.userName, email: SMOKE.email, emailVerified: new Date(), currency: 'USD' },
  });
  const friend = await prisma.user.create({
    data: { name: SMOKE.friendName, email: SMOKE.friendEmail, currency: 'USD' },
  });
  // A second friend, not in any group with me: added to the group the test creates.
  const other = await prisma.user.create({
    data: { name: SMOKE.otherName, email: SMOKE.otherEmail, currency: 'USD' },
  });
  await prisma.friendship.createMany({
    data: [friend, other].flatMap((f) => [
      { userId: me.id, friendId: f.id },
      { userId: f.id, friendId: me.id },
    ]),
  });
  const group = await prisma.group.create({
    data: {
      name: SMOKE.groupName,
      publicId: SMOKE.groupPublicId,
      defaultCurrency: 'USD',
      createdBy: { connect: { id: me.id } },
    },
  });
  await prisma.groupUser.createMany({
    data: [me, friend].map((user) => ({ groupId: group.id, userId: user.id })),
  });
  // The friend's group I'm not in yet: the test joins it through its invite link.
  const invited = await prisma.group.create({
    data: {
      name: SMOKE.inviteGroupName,
      publicId: SMOKE.inviteGroupPublicId,
      defaultCurrency: 'USD',
      createdBy: { connect: { id: friend.id } },
    },
  });
  await prisma.groupUser.create({ data: { groupId: invited.id, userId: friend.id } });
};

/**
 * What the app saved, for expectations.mjs: every expense (deleted ones too) with its payers and
 * shares, and the groups with their members. Prints JSON.
 */
const check = async () => {
  const expenses = await prisma.expense.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      name: true,
      amount: true,
      currency: true,
      splitType: true,
      deletedAt: true,
      paidByUser: { select: { email: true } },
      group: { select: { name: true } },
      expenseParticipants: {
        select: { amount: true, paid: true, user: { select: { email: true } } },
      },
    },
  });
  const groups = await prisma.group.findMany({
    select: { name: true, groupUsers: { select: { user: { select: { email: true } } } } },
  });
  const me = await prisma.user.findUnique({
    where: { email: SMOKE.email },
    select: {
      currency: true,
      notificationPreferences: { select: { kind: true, channel: true, enabled: true } },
    },
  });
  process.stdout.write(`${JSON.stringify({ expenses, groups, me })}\n`);
};

const command = process.argv[2] ?? 'seed';

(async () => {
  if ('check' === command) {
    await check();
    return;
  }
  await empty();
  await seed();
  console.info(`Seeded ${SMOKE.email}, ${SMOKE.friendName} and ${SMOKE.groupName}.`);
})()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
