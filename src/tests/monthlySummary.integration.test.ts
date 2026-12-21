import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;
const SECRET = 'test-secret';

const setup = async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';
  process.env.NEXTAUTH_SECRET = SECRET;

  const [
    prisma,
    { db },
    { appRouter },
    audience,
    summary,
    runner,
    month,
    preferences,
    mailer,
    unsubscribe,
    { default: unsubscribeHandler },
  ] = await Promise.all([
    import('@prisma/client'),
    import('~/server/db'),
    import('~/server/api/root'),
    import('~/server/monthlySummary/audience'),
    import('~/server/monthlySummary/summary'),
    import('~/server/monthlySummary/runner'),
    import('~/server/monthlySummary/month'),
    import('~/server/notificationPreferences'),
    import('~/server/mailer'),
    import('~/server/monthlySummary/unsubscribe'),
    import('~/pages/api/email/unsubscribe'),
  ]);

  // Saving an expense notifies the people in it. Never reach Expo or a push service from here: Expo
  // would reject the made-up tokens below and the app would forget them, mid-test.
  db.pushNotification.findMany = (async () => []) as unknown as typeof db.pushNotification.findMany;
  db.devicePushToken.findMany = (async () => []) as unknown as typeof db.devicePushToken.findMany;

  // Activity is "added this month", so the summarised month is the real current one and the
  // runner's clock is early next month, inside the sending window.
  const realNow = new Date();
  const summaryMonth = month.toMonthKey(realNow);
  const tickNow = new Date(Date.UTC(realNow.getUTCFullYear(), realNow.getUTCMonth() + 1, 2, 10));
  const minutesLater = (minutes: number) => new Date(tickNow.getTime() + minutes * 60_000);
  const longAgo = new Date(realNow.getTime() - 90 * 24 * 3600 * 1000);

  // A domain the audience accepts (example.com, which other tests use, is left out).
  const suffix = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
  const emailOf = (name: string) => `${name}-${suffix}@test.splitpro.app`;

  type TestUser = { id: number; name: string | null; email: string | null };
  const createUser = (
    name: string,
    {
      signedUp = true,
      email = emailOf(name.toLowerCase()),
      createdAt = longAgo,
    }: { signedUp?: boolean; email?: string; createdAt?: Date } = {},
  ) =>
    db.user.create({
      data: { name, email, currency: 'USD', createdAt, emailVerified: signedUp ? createdAt : null },
    });

  const webPush = (userId: number, endpoint = `https://push.splitpro.invalid/${randomUUID()}`) =>
    db.pushNotification.create({
      data: {
        userId,
        subscription: JSON.stringify({ endpoint, keys: { p256dh: 'x', auth: 'y' } }),
      },
    });
  const appPush = async (userId: number, expires: Date) => {
    const session = await db.session.create({
      data: { sessionToken: randomUUID(), userId, expires },
    });
    await db.devicePushToken.create({
      data: {
        userId,
        token: `ExponentPushToken[${randomUUID()}]`,
        platform: 'ios',
        sessionId: session.id,
      },
    });
  };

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
    }: { amount: number; currency: string; userIds: number[]; groupId?: number },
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

  // Alice has web push and Bob the app; Ivy signed up this month without notifications. Everyone
  // else is left out for a reason: Carol never signed in, Dave deleted his account, Erin has
  // nothing to say, Frank unsubscribed, Gina's address is a placeholder, Hank has no
  // notifications, and Jack's app session expired.
  const alice = await createUser('Alice');
  const bob = await createUser('Bob');
  const carol = await createUser('Carol', { signedUp: false });
  const dave = await createUser('Dave');
  const erin = await createUser('Erin');
  const frank = await createUser('Frank');
  const gina = await createUser('Gina', { email: `gina-${suffix}@example.com` });
  const hank = await createUser('Hank');
  const ivy = await createUser('Ivy', { createdAt: realNow });
  const jack = await createUser('Jack');
  const people = { alice, bob, carol, dave, erin, frank, gina, hank, ivy, jack };
  const ids = Object.values(people).map((user) => user.id);

  await webPush(alice.id);
  await appPush(bob.id, new Date(realNow.getTime() + 30 * 24 * 3600 * 1000));
  await webPush(erin.id);
  await webPush(frank.id);
  await webPush(gina.id);
  await webPush(carol.id);
  await appPush(jack.id, new Date(realNow.getTime() - 24 * 3600 * 1000));

  const friends = [bob, carol, dave, frank, gina, hank, ivy, jack];
  await db.friendship.createMany({
    data: friends.flatMap((friend) => [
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

  // Bob owes Alice USD 50 outside any group; Bob and Carol owe her EUR 30 each in Lisbon. Dave,
  // Frank, Gina, Hank, Ivy and Jack owe her USD 20 or 5.
  await addExpense(alice, { amount: 100, currency: 'USD', userIds: [alice.id, bob.id] });
  await addExpense(alice, {
    amount: 90,
    currency: 'EUR',
    userIds: [alice.id, bob.id, carol.id],
    groupId: lisbon.id,
  });
  await addExpense(alice, { amount: 40, currency: 'USD', userIds: [alice.id, dave.id] });
  for (const friend of [frank, gina, hank, ivy, jack]) {
    await addExpense(alice, { amount: 10, currency: 'USD', userIds: [alice.id, friend.id] });
  }
  await db.user.update({
    where: { id: dave.id },
    data: { deletedAt: new Date(), name: null, email: null },
  });
  await preferences.setNotificationPreference(db, frank.id, {
    kind: preferences.NotificationKind.MONTHLY_SUMMARY,
    channel: preferences.NotificationChannel.EMAIL,
    enabled: false,
  });

  const RUNNER_KEYS = [
    'monthly_summary_enabled',
    'monthly_summary_active_months',
    'monthly_summary_daily_limit',
    'monthly_summary_planned_month',
    'monthly_summary_reported_month',
    'monthly_summary_lease',
  ];
  // Start the month clean in case an earlier run of this file planned it.
  await db.monthlySummaryEmail.deleteMany({ where: { month: summaryMonth } });
  await db.appMetadata.deleteMany({ where: { key: { in: RUNNER_KEYS } } });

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
      secret: SECRET,
      ...options,
    });

  /** Calls the unsubscribe endpoint like a mail client's one-click POST. */
  const oneClick = async (
    userId: number,
    token = unsubscribe.signUnsubscribeToken(userId, SECRET),
  ) => {
    const response = { status: 0, body: undefined as unknown };
    const res = {
      status: (code: number) => {
        response.status = code;
        return res;
      },
      json: (body: unknown) => {
        response.body = body;
        return res;
      },
      redirect: (code: number) => {
        response.status = code;
        return res;
      },
      setHeader: () => res,
      end: () => res,
    };
    await unsubscribeHandler(
      {
        method: 'POST',
        query: { u: String(userId), t: token },
        body: { 'List-Unsubscribe': 'One-Click' },
      } as never,
      res as never,
    );
    return response;
  };

  const extraUserIds: number[] = [];
  const cleanup = async () => {
    ids.push(...extraUserIds);
    await db.monthlySummaryEmail.deleteMany({ where: { userId: { in: ids } } });
    await db.appMetadata.deleteMany({ where: { key: { in: RUNNER_KEYS } } });
    await db.group.delete({ where: { id: lisbon.id } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  };

  return {
    db,
    audience,
    summary,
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
    oneClick,
    callerFor,
    webPush,
    cleanup,
    extraUserIds,
  };
};

void test(
  'monthly summary: audience, preferences, money and idempotent sending',
  { skip: !databaseUrl },
  async (t) => {
    const s = await setup();
    const { people } = s;
    const MONTHLY_EMAIL = {
      kind: s.preferences.NotificationKind.MONTHLY_SUMMARY,
      channel: s.preferences.NotificationChannel.EMAIL,
    };

    try {
      await t.test(
        'preferences default to on, and a choice is stored per kind and channel',
        async () => {
          assert.deepEqual(await s.preferences.getNotificationSettings(s.db, people.alice.id), [
            { ...MONTHLY_EMAIL, enabled: true },
          ]);
          assert.equal(
            await s.db.notificationPreference.count({ where: { userId: people.alice.id } }),
            0,
          );

          const caller = s.callerFor(people.hank);
          assert.deepEqual(await caller.user.getNotificationPreferences(), [
            { ...MONTHLY_EMAIL, enabled: true },
          ]);
          assert.deepEqual(
            await caller.user.setNotificationPreference({ ...MONTHLY_EMAIL, enabled: false }),
            [{ ...MONTHLY_EMAIL, enabled: false }],
          );
          assert.deepEqual(
            await caller.user.setNotificationPreference({ ...MONTHLY_EMAIL, enabled: true }),
            [{ ...MONTHLY_EMAIL, enabled: true }],
          );
          await assert.rejects(
            caller.user.setNotificationPreference({
              kind: MONTHLY_EMAIL.kind,
              channel: s.preferences.NotificationChannel.PUSH,
              enabled: false,
            }),
          );
        },
      );

      await t.test(
        'the unsubscribe link writes the same preference, and only with a valid token',
        async () => {
          assert.equal((await s.oneClick(people.hank.id, 'A'.repeat(43))).status, 400);
          assert.equal(
            await s.preferences.isNotificationEnabled(
              s.db,
              people.hank.id,
              MONTHLY_EMAIL.kind,
              MONTHLY_EMAIL.channel,
            ),
            true,
          );
          assert.equal((await s.oneClick(people.hank.id)).status, 200);
          const row = await s.db.notificationPreference.findUnique({
            where: { userId_kind_channel: { userId: people.hank.id, ...MONTHLY_EMAIL } },
          });
          assert.equal(row?.enabled, false);
          await s
            .callerFor(people.hank)
            .user.setNotificationPreference({ ...MONTHLY_EMAIL, enabled: true });
        },
      );

      await t.test('turning web push off forgets only that browser subscription', async () => {
        const caller = s.callerFor(people.hank);
        await s.webPush(people.hank.id, 'https://push.splitpro.invalid/hank');
        await caller.user.removePushNotification({
          endpoint: 'https://push.splitpro.invalid/other',
        });
        assert.equal(await s.db.pushNotification.count({ where: { userId: people.hank.id } }), 1);
        await caller.user.removePushNotification({
          endpoint: 'https://push.splitpro.invalid/hank',
        });
        assert.equal(await s.db.pushNotification.count({ where: { userId: people.hank.id } }), 0);
      });

      await t.test(
        'the audience: notifications on or new, signed in, with something to say',
        async () => {
          const members = await s.audience.getMonthlySummaryAudience(s.db, {
            month: s.summaryMonth,
            now: s.tickNow,
            activeWithinMonths: 6,
          });
          const ours = Object.fromEntries(
            Object.entries(people)
              .map(([name, user]) => [name, members.find((row) => row.userId === user.id)] as const)
              .filter(([, row]) => row),
          );
          assert.deepEqual(Object.keys(ours), ['alice', 'bob', 'ivy']);
          assert.deepEqual(
            {
              webPush: ours.alice?.webPush,
              nativePush: ours.alice?.nativePush,
              newUser: ours.alice?.newUser,
            },
            { webPush: true, nativePush: false, newUser: false },
          );
          assert.equal(ours.bob?.nativePush, true);
          assert.deepEqual(
            {
              webPush: ours.ivy?.webPush,
              nativePush: ours.ivy?.nativePush,
              newUser: ours.ivy?.newUser,
            },
            { webPush: false, nativePush: false, newUser: true },
          );

          // An activity cut-off in the future leaves everyone out.
          const later = await s.audience.getMonthlySummaryAudience(s.db, {
            month: s.summaryMonth,
            now: new Date(s.tickNow.getTime() + 400 * 24 * 3600 * 1000),
            activeWithinMonths: 6,
          });
          assert.ok(
            !later.some((row) =>
              [people.alice.id, people.bob.id, people.ivy.id].includes(row.userId),
            ),
          );
        },
      );

      await t.test(
        'per-currency totals from real balances; deleted people out of the list',
        async () => {
          const result = await s.summary.loadMonthlySummary(
            s.db,
            { id: people.alice.id, currency: 'USD' },
            s.summaryMonth,
          );
          // USD: Bob 50 + Dave 20 + five friends at 5. EUR: Bob 30 + Carol 30. Never mixed.
          assert.deepEqual(result.totals, [
            { currency: 'USD', amount: 9_500 },
            { currency: 'EUR', amount: 6_000 },
          ]);
          assert.deepEqual(
            result.people.map((line) => [line.name, line.amounts]),
            [
              [
                'Bob',
                [
                  { currency: 'USD', amount: 5_000 },
                  { currency: 'EUR', amount: 3_000 },
                ],
              ],
              ['Frank', [{ currency: 'USD', amount: 500 }]],
              ['Gina', [{ currency: 'USD', amount: 500 }]],
              ['Hank', [{ currency: 'USD', amount: 500 }]],
              ['Ivy', [{ currency: 'USD', amount: 500 }]],
            ],
          );
          // Jack and Carol; Dave (deleted) isn't counted.
          assert.equal(result.morePeople, 2);
          assert.deepEqual(result.activity, { expenses: 8, settlements: 0 });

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
        const first = await s.tick();
        assert.ok(first.planned && 3 <= first.planned);
        await s.tick();
        await s.tick({ now: s.minutesLater(60) });

        const mail = s.mine();
        assert.deepEqual(
          mail.map((m) => m.to).sort(),
          [people.alice.email, people.bob.email, people.ivy.email].sort(),
        );
        const toAlice = mail.find((m) => m.to === people.alice.email)!;
        assert.ok(toAlice.text.includes("You're owed: USD 95.00, EUR 60.00"));
        assert.match(
          toAlice.headers['List-Unsubscribe'] ?? '',
          new RegExp(`^<https://splitpro\\.app/api/email/unsubscribe\\?u=${people.alice.id}&t=`),
        );
        assert.equal((await s.rowOf(people.alice.id))?.status, 'SENT');
      });

      await t.test('two instances ticking at once still send it once', async () => {
        await s.db.monthlySummaryEmail.update({
          where: { month_userId: { month: s.summaryMonth, userId: people.ivy.id } },
          data: { status: 'PENDING', attempts: 0, sentAt: null },
        });
        const before = s.mine().length;
        const results = await Promise.all([s.tick(), s.tick(), s.tick()]);
        assert.deepEqual(
          s
            .mine()
            .slice(before)
            .map((m) => m.to),
          [people.ivy.email],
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
        assert.equal((await s.oneClick(people.bob.id)).status, 200);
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
