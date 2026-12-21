import assert from 'node:assert/strict';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;

const setup = async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';

  const [prisma, { db }, { appRouter }, audience, summary, runner, month, preferences, mailer] =
    await Promise.all([
      import('@prisma/client'),
      import('~/server/db'),
      import('~/server/api/root'),
      import('~/server/monthlySummary/audience'),
      import('~/server/monthlySummary/summary'),
      import('~/server/monthlySummary/runner'),
      import('~/server/monthlySummary/month'),
      import('~/server/monthlySummary/preferences'),
      import('~/server/mailer'),
    ]);

  // Activity is "added this month", so the summarised month is the real current one and the
  // runner's clock is early next month, inside the sending window.
  const realNow = new Date();
  const summaryMonth = month.toMonthKey(realNow);
  const tickNow = new Date(Date.UTC(realNow.getUTCFullYear(), realNow.getUTCMonth() + 1, 2, 10));
  const minutesLater = (minutes: number) => new Date(tickNow.getTime() + minutes * 60_000);

  // A domain the audience accepts (example.com, which other tests use, is left out).
  const suffix = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
  const emailOf = (name: string) => `${name}-${suffix}@test.splitpro.app`;

  type TestUser = { id: number; name: string | null; email: string | null };
  const createUser = (
    name: string,
    { signedUp = true, email = emailOf(name.toLowerCase()) } = {},
  ) =>
    db.user.create({
      data: { name, email, currency: 'USD', emailVerified: signedUp ? new Date() : null },
    });

  const callerFor = (user: TestUser) =>
    appRouter.createCaller({
      db,
      ip: 'test',
      session: {
        expires: new Date(Date.now() + 60_000).toISOString(),
        user: { id: user.id, name: user.name, email: user.email, currency: 'USD' },
      },
    });

  /** `payer` pays `amount` (major units) split equally between `userIds`. */
  const addExpense = (
    payer: TestUser,
    {
      amount,
      currency,
      userIds,
      groupId,
    }: {
      amount: number;
      currency: string;
      userIds: number[];
      groupId?: number;
    },
  ) => {
    const share = amount / userIds.length;
    const input = {
      paidBy: payer.id,
      name: 'Dinner',
      category: 'general',
      amount,
      splitType: prisma.SplitType.EQUAL,
      currency,
      participants: userIds.map((id) => ({
        userId: id,
        amount: id === payer.id ? amount - share : -share,
      })),
    };
    return groupId
      ? callerFor(payer).group.addOrEditExpense({ ...input, groupId })
      : callerFor(payer).user.addOrEditExpense(input);
  };

  const alice = await createUser('Alice');
  const bob = await createUser('Bob');
  const carol = await createUser('Carol', { signedUp: false });
  const dave = await createUser('Dave');
  const erin = await createUser('Erin');
  const frank = await createUser('Frank');
  const gina = await createUser('Gina', { email: `gina-${suffix}@example.com` });
  const people = { alice, bob, carol, dave, erin, frank, gina };
  const ids = Object.values(people).map((user) => user.id);

  await db.friendship.createMany({
    data: [bob, carol, dave, frank, gina].flatMap((friend) => [
      { userId: alice.id, friendId: friend.id },
      { userId: friend.id, friendId: alice.id },
    ]),
  });
  const lisbon = await db.group.create({
    data: { name: 'Lisbon', publicId: `lisbon-${suffix}`, userId: alice.id },
  });
  await db.groupUser.createMany({
    data: [alice, bob, carol].map((user) => ({ groupId: lisbon.id, userId: user.id })),
  });

  // Bob owes Alice USD 50 outside any group; Bob and Carol owe her EUR 30 each in Lisbon.
  await addExpense(alice, { amount: 100, currency: 'USD', userIds: [alice.id, bob.id] });
  await addExpense(alice, {
    amount: 90,
    currency: 'EUR',
    userIds: [alice.id, bob.id, carol.id],
    groupId: lisbon.id,
  });
  // Dave owes Alice USD 20, then deletes his account (as account deletion leaves the row).
  await addExpense(alice, { amount: 40, currency: 'USD', userIds: [alice.id, dave.id] });
  await db.user.update({
    where: { id: dave.id },
    data: { deletedAt: new Date(), name: null, email: null },
  });
  // Frank owes Alice USD 5 and turned the email off. Gina's address can't receive mail.
  await addExpense(alice, { amount: 10, currency: 'USD', userIds: [alice.id, frank.id] });
  await preferences.setMonthlySummaryEmail(db, frank.id, false);
  await addExpense(alice, { amount: 10, currency: 'USD', userIds: [alice.id, gina.id] });

  // Start the month clean in case an earlier run of this file planned it.
  await db.monthlySummaryEmail.deleteMany({ where: { month: summaryMonth } });
  await db.appMetadata.deleteMany({
    where: {
      key: {
        in: [
          'monthly_summary_planned_month',
          'monthly_summary_reported_month',
          'monthly_summary_lease',
        ],
      },
    },
  });

  const setSetting = (key: string, value: string) =>
    db.appMetadata.upsert({ where: { key }, create: { key, value }, update: { value } });

  const sent: { to: string; subject: string; text: string; headers: Record<string, string> }[] = [];
  const mine = () => sent.filter((mail) => mail.to.endsWith(`-${suffix}@test.splitpro.app`));
  const recordingSender = async (mail: (typeof sent)[number]) => {
    sent.push(mail);
  };

  const rowOf = (userId: number) =>
    db.monthlySummaryEmail.findUnique({ where: { month_userId: { month: summaryMonth, userId } } });

  const tick = (options: Parameters<typeof runner.runMonthlySummaryTick>[0] = {}) =>
    runner.runMonthlySummaryTick({
      now: tickNow,
      send: recordingSender,
      sendIntervalMs: 0,
      batchSize: 10_000,
      appUrl: 'https://splitpro.app',
      secret: 'test-secret',
      ...options,
    });

  const extraUserIds: number[] = [];
  const cleanup = async () => {
    ids.push(...extraUserIds);
    await db.monthlySummaryEmail.deleteMany({ where: { userId: { in: ids } } });
    await db.appMetadata.deleteMany({
      where: {
        key: {
          in: [
            'monthly_summary_enabled',
            'monthly_summary_audience',
            'monthly_summary_active_months',
            'monthly_summary_daily_limit',
            'monthly_summary_planned_month',
            'monthly_summary_reported_month',
            'monthly_summary_lease',
          ],
        },
      },
    });
    await db.group.delete({ where: { id: lisbon.id } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  };

  return {
    db,
    audience,
    summary,
    runner,
    mailer,
    preferences,
    people,
    summaryMonth,
    tickNow,
    minutesLater,
    setSetting,
    sent,
    mine,
    rowOf,
    tick,
    cleanup,
    extraUserIds,
  };
};

void test(
  'monthly summary: audience, money and idempotent sending',
  { skip: !databaseUrl },
  async (t) => {
    const s = await setup();
    const { people } = s;

    try {
      await t.test(
        'the audience leaves out deleted, settled, unsubscribed and placeholder addresses',
        async () => {
          const options = { month: s.summaryMonth, now: s.tickNow, activeWithinMonths: 6 };
          const signedUp = await s.audience.getMonthlySummaryAudience(s.db, {
            ...options,
            audience: 'signed-up',
          });
          const withInvited = await s.audience.getMonthlySummaryAudience(s.db, {
            ...options,
            audience: 'signed-up-and-invited',
          });
          const ours = (rows: { userId: number; invited: boolean }[]) =>
            Object.entries(people)
              .filter(([, user]) => rows.some((row) => row.userId === user.id))
              .map(([name]) => name);

          assert.deepEqual(ours(signedUp), ['alice', 'bob']);
          assert.deepEqual(ours(withInvited), ['alice', 'bob', 'carol']);
          assert.equal(withInvited.find((row) => row.userId === people.carol.id)?.invited, true);
          assert.equal(withInvited.find((row) => row.userId === people.alice.id)?.invited, false);

          // An activity cut-off in the future leaves everyone out.
          const later = await s.audience.getMonthlySummaryAudience(s.db, {
            ...options,
            now: new Date(s.tickNow.getTime() + 400 * 24 * 3600 * 1000),
            audience: 'signed-up-and-invited',
          });
          assert.deepEqual(ours(later), []);
        },
      );

      await t.test(
        'per-currency totals from real balances, with group and friend lines',
        async () => {
          const result = await s.summary.loadMonthlySummary(
            s.db,
            { id: people.alice.id, currency: 'USD' },
            s.summaryMonth,
          );
          // USD: Bob 50 + Dave 20 + Frank 5 + Gina 5. EUR: Bob 30 + Carol 30. Never mixed.
          assert.deepEqual(result.totals, [
            { currency: 'USD', amount: 8_000 },
            { currency: 'EUR', amount: 6_000 },
          ]);
          assert.deepEqual(
            result.people.map((line) => [line.kind, line.name, line.amounts]),
            [
              [
                'person',
                'Bob',
                [
                  { currency: 'USD', amount: 5_000 },
                  { currency: 'EUR', amount: 3_000 },
                ],
              ],
              ['deleted-person', null, [{ currency: 'USD', amount: 2_000 }]],
              ['person', 'Frank', [{ currency: 'USD', amount: 500 }]],
              ['person', 'Gina', [{ currency: 'USD', amount: 500 }]],
              ['person', 'Carol', [{ currency: 'EUR', amount: 3_000 }]],
            ],
          );
          assert.deepEqual(result.groups, [
            { name: 'Lisbon', kind: 'group', amounts: [{ currency: 'EUR', amount: 6_000 }] },
          ]);
          assert.deepEqual(result.activity, { expenses: 5, settlements: 0 });

          const bob = await s.summary.loadMonthlySummary(
            s.db,
            { id: people.bob.id, currency: 'USD' },
            s.summaryMonth,
          );
          assert.deepEqual(bob.totals, [
            { currency: 'USD', amount: -5_000 },
            { currency: 'EUR', amount: -3_000 },
          ]);

          const erin = await s.summary.loadMonthlySummary(
            s.db,
            { id: people.erin.id, currency: 'USD' },
            s.summaryMonth,
          );
          assert.equal(s.summary.isEmptySummary(erin), true);
        },
      );

      await t.test(
        'nothing is sent while the kill switch is off or outside the window',
        async () => {
          assert.equal((await s.tick()).skipped, 'disabled');
          await s.setSetting('monthly_summary_enabled', 'true');
          assert.equal(
            (await s.tick({ now: new Date(Date.UTC(2027, 0, 12, 10)) })).skipped,
            'outside-window',
          );
          assert.equal(
            (await s.tick({ now: new Date(Date.UTC(2027, 0, 1, 8)) })).skipped,
            'outside-window',
          );
          assert.equal(s.sent.length, 0);
          assert.equal(await s.rowOf(people.alice.id), null);
        },
      );

      await t.test('each person gets it once, however often the tick runs', async () => {
        await s.setSetting('monthly_summary_audience', 'signed-up-and-invited');
        const first = await s.tick();
        assert.ok(first.planned && 3 <= first.planned);
        await s.tick();
        await s.tick({ now: s.minutesLater(60) });

        const mail = s.mine();
        assert.deepEqual(
          mail.map((m) => m.to).sort(),
          [people.alice.email, people.bob.email, people.carol.email].sort(),
        );
        const toCarol = mail.find((m) => m.to === people.carol.email)!;
        assert.ok(toCarol.text.includes('Alice added you to SplitPro'));
        assert.match(
          toCarol.headers['List-Unsubscribe'] ?? '',
          new RegExp(`^<https://splitpro\\.app/api/email/unsubscribe\\?u=${people.carol.id}&t=`),
        );
        const toAlice = mail.find((m) => m.to === people.alice.email)!;
        assert.ok(toAlice.text.includes("You're owed: USD 80.00, EUR 60.00"));
        assert.equal((await s.rowOf(people.alice.id))?.status, 'SENT');
      });

      await t.test('two instances ticking at once still send it once', async () => {
        await s.db.monthlySummaryEmail.update({
          where: { month_userId: { month: s.summaryMonth, userId: people.carol.id } },
          data: { status: 'PENDING', attempts: 0, sentAt: null },
        });
        const before = s.mine().length;
        const results = await Promise.all([s.tick(), s.tick(), s.tick()]);
        assert.deepEqual(
          s
            .mine()
            .slice(before)
            .map((m) => m.to),
          [people.carol.email],
        );
        assert.ok(results.some((result) => 'busy' === result.skipped));
      });

      await t.test('a definite failure is retried later; an uncertain one never', async () => {
        const reset = (userId: number) =>
          s.db.monthlySummaryEmail.update({
            where: { month_userId: { month: s.summaryMonth, userId } },
            data: { status: 'PENDING', attempts: 0, sentAt: null },
          });
        await reset(people.alice.id);
        await reset(people.bob.id);
        const before = s.mine().length;

        const failing = async (mail: { to: string }) => {
          if (mail.to === people.alice.email) {
            throw new s.mailer.MailNotSentError({ code: 'ECONNRESET' });
          }
          if (mail.to === people.bob.email) {
            throw new s.mailer.MailNotSentError({ responseCode: 451 });
          }
        };
        const result = await s.tick({ send: failing });
        assert.equal((await s.rowOf(people.alice.id))?.status, 'UNCERTAIN');
        assert.equal((await s.rowOf(people.alice.id))?.reason, 'ECONNRESET');
        const bobRow = await s.rowOf(people.bob.id);
        assert.equal(bobRow?.status, 'FAILED');
        assert.equal(bobRow?.responseCode, 451);
        assert.ok(1 <= result.failed && 1 <= result.uncertain);

        // Too soon to retry: nothing goes out.
        await s.tick();
        assert.equal(s.mine().length, before);

        // Later, Bob's goes out and Alice's (which may have been delivered) doesn't.
        await s.tick({ now: s.minutesLater(31) });
        assert.deepEqual(
          s
            .mine()
            .slice(before)
            .map((m) => m.to),
          [people.bob.email],
        );
        assert.equal((await s.rowOf(people.bob.id))?.status, 'SENT');
        assert.equal((await s.rowOf(people.bob.id))?.attempts, 2);
        assert.equal((await s.rowOf(people.alice.id))?.status, 'UNCERTAIN');
      });

      await t.test('a send interrupted mid-way is never repeated', async () => {
        await s.db.monthlySummaryEmail.update({
          where: { month_userId: { month: s.summaryMonth, userId: people.alice.id } },
          data: { status: 'SENDING' },
        });
        const before = s.mine().length;
        await s.tick({ now: s.minutesLater(120) });
        assert.equal(s.mine().length, before);
        assert.equal((await s.rowOf(people.alice.id))?.status, 'SENDING');
      });

      await t.test('someone who unsubscribes after the month was planned is skipped', async () => {
        await s.db.monthlySummaryEmail.update({
          where: { month_userId: { month: s.summaryMonth, userId: people.bob.id } },
          data: { status: 'PENDING', attempts: 0 },
        });
        await callerForUnsubscribe(s, people.bob.id);
        const before = s.mine().length;
        await s.tick({ now: s.minutesLater(150) });
        assert.equal(s.mine().length, before);
        const row = await s.rowOf(people.bob.id);
        assert.equal(row?.status, 'SKIPPED');
        assert.equal(row?.reason, 'unsubscribed');
      });

      await t.test('turning the switch off stops a tick that is already sending', async () => {
        const fillers = await Promise.all(
          Array.from({ length: 12 }, (_, index) =>
            s.db.user.create({
              data: {
                name: `Filler ${index}`,
                email: `filler-${index}-${people.alice.email}`,
                emailVerified: new Date(),
              },
            }),
          ),
        );
        s.extraUserIds.push(...fillers.map((user) => user.id));
        await s.db.monthlySummaryEmail.createMany({
          data: fillers.map((user) => ({ month: s.summaryMonth, userId: user.id })),
        });
        // Give them something to say: a balance with Alice.
        await s.db.balance.createMany({
          data: fillers.map((user) => ({
            userId: user.id,
            friendId: people.alice.id,
            currency: 'USD',
            amount: 100,
          })),
        });

        let sends = 0;
        const result = await s.tick({
          now: s.minutesLater(170),
          send: async () => {
            sends += 1;
            if (5 === sends) {
              await s.setSetting('monthly_summary_enabled', 'false');
            }
          },
        });
        assert.equal(sends, 10);
        assert.equal(result.stoppedEarly, true);
        assert.equal(
          await s.db.monthlySummaryEmail.count({
            where: {
              month: s.summaryMonth,
              userId: { in: fillers.map((user) => user.id) },
              status: 'PENDING',
            },
          }),
          2,
        );
        await s.setSetting('monthly_summary_enabled', 'true');
      });

      await t.test('the daily cap holds sending back', async () => {
        await s.setSetting('monthly_summary_daily_limit', '0');
        assert.equal((await s.tick({ now: s.minutesLater(180) })).skipped, 'daily-limit');
      });
    } finally {
      await s.cleanup();
      await s.db.$disconnect();
    }
  },
);

/** Turns the email off the way the email's link does. */
const callerForUnsubscribe = async (s: Awaited<ReturnType<typeof setup>>, userId: number) => {
  await s.preferences.setMonthlySummaryEmail(s.db, userId, false);
  const preference = await s.db.emailPreference.findUnique({ where: { userId } });
  assert.equal(preference?.monthlySummary, false);
};
