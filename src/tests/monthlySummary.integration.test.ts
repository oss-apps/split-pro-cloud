/**
 * The monthly summary email against a real database: its totals are the Balances page's, the kill
 * switch sends nothing, and nobody gets it twice however the runs overlap. useSend is faked.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

import { type NextApiRequest, type NextApiResponse } from 'next';

import { type BatchResult, type OutgoingEmail } from '~/server/usesend';

const databaseUrl = process.env.TEST_DATABASE_URL;
const SECRET = 'test-secret';
const SENDER = 'SplitPro <summary@updates.splitpro.app>';
const RUNNER_KEYS = [
  'monthly_summary_enabled',
  'monthly_summary_active_months',
  'monthly_summary_planned_month',
  'monthly_summary_reported_month',
  'monthly_summary_lease',
  'monthly_summary_paused',
];

const setup = async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';
  process.env.NEXTAUTH_SECRET = SECRET;
  process.env.MONTHLY_SUMMARY_FROM_EMAIL = SENDER;

  const [prisma, { db }, { appRouter }, summary, runner, month, usesend, unsubscribe, api] =
    await Promise.all([
      import('@prisma/client'),
      import('~/server/db'),
      import('~/server/api/root'),
      import('~/server/monthlySummary/summary'),
      import('~/server/monthlySummary/runner'),
      import('~/server/monthlySummary/month'),
      import('~/server/usesend'),
      import('~/server/monthlySummary/unsubscribe'),
      import('~/pages/api/email/unsubscribe'),
    ]);

  // Saving an expense notifies the people in it: never reach a push service from here.
  db.pushNotification.findMany = (async () => []) as unknown as typeof db.pushNotification.findMany;
  db.devicePushToken.findMany = (async () => []) as unknown as typeof db.devicePushToken.findMany;

  // Expenses are added now, so the month summarised is this one and the runner's clock is early
  // next month, inside the sending window.
  const realNow = new Date();
  const summaryMonth = month.toMonthKey(realNow);
  const tickNow = new Date(Date.UTC(realNow.getUTCFullYear(), realNow.getUTCMonth() + 1, 2, 10));
  const minutesLater = (minutes: number) => new Date(tickNow.getTime() + minutes * 60_000);
  const longAgo = new Date(realNow.getTime() - 90 * 24 * 3600 * 1000);

  const suffix = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
  const createUser = (name: string, { signedUp = true } = {}) =>
    db.user.create({
      data: {
        name,
        email: `${name.toLowerCase()}-${suffix}@test.splitpro.app`,
        currency: 'USD',
        createdAt: longAgo,
        emailVerified: signedUp ? longAgo : null,
      },
    });
  const webPush = (userId: number) =>
    db.pushNotification.create({
      data: {
        userId,
        subscription: JSON.stringify({
          endpoint: `https://push.splitpro.invalid/${randomUUID()}`,
          keys: { p256dh: 'x', auth: 'y' },
        }),
      },
    });

  type TestUser = Awaited<ReturnType<typeof createUser>>;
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

  // Alice, Bob and Ivy have web push, so they're in the audience; Carol never signed in, and
  // Dave deleted his account after sharing an expense.
  const alice = await createUser('Alice');
  const bob = await createUser('Bob');
  const carol = await createUser('Carol', { signedUp: false });
  const dave = await createUser('Dave');
  const ivy = await createUser('Ivy');
  const people = { alice, bob, carol, dave, ivy };
  const ids = Object.values(people).map((user) => user.id);
  await Promise.all([alice, bob, ivy].map((user) => webPush(user.id)));
  const pairs = [
    [alice, bob],
    [alice, carol],
    [alice, dave],
    [bob, ivy],
  ] as const;
  await db.friendship.createMany({
    data: pairs.flatMap(([a, b]) => [
      { userId: a.id, friendId: b.id },
      { userId: b.id, friendId: a.id },
    ]),
  });

  const lisbon = await db.group.create({
    data: { name: 'Lisbon', publicId: `lisbon-${suffix}`, userId: alice.id },
  });
  await db.groupUser.createMany({
    data: [alice, bob, carol].map((user) => ({ groupId: lisbon.id, userId: user.id })),
  });

  // USD: Bob owes Alice 50, Dave (deleted) 20. EUR in Lisbon: Bob and Carol owe her 30 each.
  // GBP: Alice owes Bob 12. Ivy owes Bob USD 8.
  await addExpense(alice, { amount: 100, currency: 'USD', userIds: [alice.id, bob.id] });
  await addExpense(alice, {
    amount: 90,
    currency: 'EUR',
    userIds: [alice.id, bob.id, carol.id],
    groupId: lisbon.id,
  });
  await addExpense(alice, { amount: 40, currency: 'USD', userIds: [alice.id, dave.id] });
  await addExpense(bob, { amount: 24, currency: 'GBP', userIds: [alice.id, bob.id] });
  await addExpense(bob, { amount: 16, currency: 'USD', userIds: [bob.id, ivy.id] });
  await db.user.update({
    where: { id: dave.id },
    data: { deletedAt: new Date(), name: null, email: null },
  });

  // Start clean in case an earlier run of this file planned the month.
  await db.monthlySummaryEmail.deleteMany({ where: { month: summaryMonth } });
  await db.appMetadata.deleteMany({ where: { key: { in: RUNNER_KEYS } } });

  const setSwitch = (value: string) =>
    db.appMetadata.upsert({
      where: { key: 'monthly_summary_enabled' },
      create: { key: 'monthly_summary_enabled', value },
      update: { value },
    });

  /** A fake useSend: records every email handed to it, and answers `answer()` (sent by default). */
  const sent: OutgoingEmail[] = [];
  const mine = () => sent.filter((mail) => mail.to.endsWith(`-${suffix}@test.splitpro.app`));
  const fakeUseSend =
    (answer?: (emails: OutgoingEmail[]) => BatchResult | Promise<BatchResult>) =>
    async (emails: OutgoingEmail[]): Promise<BatchResult> => {
      // Slow enough for overlapping runs to interleave.
      await new Promise((resolve) => setTimeout(resolve, 20));
      const result = answer
        ? await answer(emails)
        : { kind: 'sent' as const, emailIds: emails.map(() => randomUUID()) };
      if ('sent' === result.kind || 'uncertain' === result.kind) {
        sent.push(...emails);
      }
      return result;
    };

  /** What would have gone to Discord. */
  const notified: string[] = [];
  const tick = (options: Parameters<typeof runner.runMonthlySummaryTick>[0] = {}) =>
    runner.runMonthlySummaryTick({
      now: tickNow,
      sendBatch: fakeUseSend(),
      appUrl: 'https://splitpro.app',
      secret: SECRET,
      configured: true,
      notify: async (message) => {
        notified.push(message);
        return true;
      },
      ...options,
    });
  const resume = () => db.appMetadata.deleteMany({ where: { key: 'monthly_summary_paused' } });

  const rowOf = (userId: number) =>
    db.monthlySummaryEmail.findUnique({ where: { month_userId: { month: summaryMonth, userId } } });
  const resetRow = (userId: number) =>
    db.monthlySummaryEmail.update({
      where: { month_userId: { month: summaryMonth, userId } },
      data: { status: 'PENDING', attempts: 0, sentAt: null },
    });

  /** Calls the unsubscribe endpoint with a link's `u` and `t`. */
  const callUnsubscribe = async (
    method: string,
    query: Record<string, string>,
    body: Record<string, string> = {},
  ) => {
    const answer = { status: 0, location: '' };
    const res = {
      status: (status: number) => {
        answer.status = status;
        return res;
      },
      json: () => res,
      redirect: (status: number, location: string) => Object.assign(answer, { status, location }),
    };
    await api.default(
      { method, query, body } as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );
    return answer;
  };
  const isSubscribed = async (userId: number) =>
    !(await db.notificationPreference.findFirst({ where: { userId, enabled: false } }));

  const cleanup = async () => {
    await db.monthlySummaryEmail.deleteMany({ where: { month: summaryMonth } });
    await db.appMetadata.deleteMany({ where: { key: { in: RUNNER_KEYS } } });
    await db.group.delete({ where: { id: lisbon.id } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  };

  return {
    db,
    summary,
    usesend,
    runner,
    people,
    summaryMonth,
    minutesLater,
    callerFor,
    setSwitch,
    sent,
    mine,
    fakeUseSend,
    notified,
    tick,
    resume,
    rowOf,
    resetRow,
    signUnsubscribeToken: unsubscribe.signUnsubscribeToken,
    callUnsubscribe,
    isSubscribed,
    cleanup,
  };
};

void test('monthly summary email', { skip: !databaseUrl }, async (t) => {
  const s = await setup();
  const { people } = s;

  try {
    await t.test('the totals per currency are the Balances page totals', async () => {
      for (const user of [people.alice, people.bob, people.ivy]) {
        const page = await s.callerFor(user).user.getBalances();
        const email = await s.summary.loadMonthlySummary(s.db, user, s.summaryMonth);
        const byCurrency = (rows: { currency: string; amount: number }[]) =>
          [...rows].sort((a, b) => a.currency.localeCompare(b.currency));
        assert.deepEqual(
          byCurrency(email.totals),
          byCurrency([...page.youGet, ...page.youOwe]),
          `totals for ${user.name}`,
        );
      }
      // Alice: owed USD 70 (Bob 50, Dave 20) and EUR 60 (Bob and Carol), owes GBP 12. Never mixed.
      const alice = await s.summary.loadMonthlySummary(s.db, people.alice, s.summaryMonth);
      assert.deepEqual(alice.totals, [
        { currency: 'USD', amount: 7_000 },
        { currency: 'EUR', amount: 6_000 },
        { currency: 'GBP', amount: -1_200 },
      ]);
    });

    await t.test('nothing is sent while the switch is off', async () => {
      let calls = 0;
      const result = await s.tick({
        sendBatch: async () => {
          calls += 1;
          return { kind: 'sent', emailIds: [] };
        },
      });
      assert.equal(result.skipped, 'disabled');
      assert.equal(calls, 0);
      assert.equal(await s.rowOf(people.alice.id), null);

      // Turned off between planning and sending: still nothing.
      await s.setSwitch('true');
      await s.setSwitch('false');
      assert.equal((await s.tick()).skipped, 'disabled');
      await s.setSwitch('TRUE');
      assert.equal((await s.tick()).skipped, 'disabled');
      assert.equal(s.sent.length, 0);
    });

    await t.test('overlapping runs send each person one email', async () => {
      await s.setSwitch('true');
      // The second run starts after the first one's lease ran out, so only the claim on each row
      // stands between them; the third finds the lease taken.
      const results = await Promise.all([s.tick(), s.tick({ now: s.minutesLater(20) }), s.tick()]);
      await s.tick({ now: s.minutesLater(60) });

      const recipients = s.mine().map((mail) => mail.to);
      assert.deepEqual(
        [...recipients].sort(),
        [people.alice.email, people.bob.email, people.ivy.email].sort(),
      );
      assert.ok(results.some((result) => 'busy' === result.skipped));
      const toAlice = s.mine().find((mail) => mail.to === people.alice.email)!;
      assert.equal(toAlice.from, SENDER);
      // Owed in two currencies and owing in a third.
      assert.match(toAlice.subject, / on SplitPro: your balances$/);
      assert.match(
        toAlice.headers?.['List-Unsubscribe'] ?? '',
        new RegExp(`^<https://splitpro\\.app/api/email/unsubscribe\\?u=${people.alice.id}&t=`),
      );
      assert.equal(toAlice.headers?.['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
      assert.equal((await s.rowOf(people.alice.id))?.status, 'SENT');
    });

    await t.test('a failed batch pauses sending until resumed, reported once', async (t) => {
      await s.resetRow(people.bob.id);
      await s.resetRow(people.ivy.id);
      const before = s.mine().length;
      const errors = t.mock.method(console, 'error', () => undefined);
      const { monthlySummaryEmail } = s.db;
      const findMany = monthlySummaryEmail.findMany.bind(monthlySummaryEmail);
      const candidates = t.mock.fn(findMany);
      monthlySummaryEmail.findMany = candidates;
      t.after(() => {
        monthlySummaryEmail.findMany = findMany;
      });
      const detail = 'Invalid sender [email]';
      const result = await s.tick({
        now: s.minutesLater(70),
        sendBatch: s.fakeUseSend(() => ({
          kind: 'failed',
          status: 403,
          code: 'FORBIDDEN',
          detail,
        })),
      });
      assert.equal(result.stoppedEarly, 'failed');
      assert.equal(candidates.mock.calls[0]?.arguments[0]?.take, 25);
      assert.ok(errors.mock.calls[0]?.arguments.join(' ').includes(detail));
      assert.match(s.notified.at(-1)!, /up to 25 failed FORBIDDEN\/403/);
      assert.ok(!s.notified.at(-1)!.includes(detail));
      const failed = await s.rowOf(people.bob.id);
      assert.equal(failed?.reason, 'FORBIDDEN');
      assert.deepEqual(
        [failed?.status, failed?.attempts, failed?.responseCode],
        ['FAILED', 1, 403],
      );

      // Someone else is pending and Bob is due a retry, but nothing goes out while paused.
      await s.resetRow(people.ivy.id);
      const next = await s.tick({ now: s.minutesLater(110) });
      assert.equal(next.skipped, 'paused');
      assert.equal(s.mine().length, before);
      assert.equal((await s.rowOf(people.ivy.id))?.status, 'PENDING');
      assert.equal(s.notified.filter((message) => message.includes('paused')).length, 1);

      // Deleting the row resumes: Bob's retry and Ivy go out.
      await s.resume();
      await s.tick({ now: s.minutesLater(120) });
      assert.deepEqual(
        s
          .mine()
          .slice(before)
          .map((mail) => mail.to)
          .sort(),
        [people.bob.email, people.ivy.email].sort(),
      );
      const sent = await s.rowOf(people.bob.id);
      assert.deepEqual([sent?.status, sent?.attempts], ['SENT', 2]);
    });

    await t.test('a batch that may have gone out pauses and is never sent again', async () => {
      await s.resetRow(people.alice.id);
      const before = s.mine().length;
      const result = await s.tick({
        now: s.minutesLater(130),
        sendBatch: s.fakeUseSend(() => ({ kind: 'uncertain', status: 502, code: 'HTTP_502' })),
      });
      assert.equal(result.stoppedEarly, 'uncertain');
      assert.equal((await s.rowOf(people.alice.id))?.status, 'UNCERTAIN');
      assert.equal((await s.tick({ now: s.minutesLater(140) })).skipped, 'paused');

      // Resumed hours later, it still isn't sent again.
      await s.resume();
      await s.tick({ now: s.minutesLater(300) });
      assert.equal(s.mine().length, before + 1);
      assert.equal((await s.rowOf(people.alice.id))?.status, 'UNCERTAIN');
    });

    await t.test(
      'a rate-limited batch goes back without pausing or costing an attempt',
      async () => {
        await s.resetRow(people.bob.id);
        const result = await s.tick({
          now: s.minutesLater(310),
          sendBatch: s.fakeUseSend(() => ({ kind: 'rate-limited' })),
        });
        assert.equal(result.stoppedEarly, 'rate-limited');
        const limited = await s.rowOf(people.bob.id);
        assert.deepEqual([limited?.status, limited?.attempts], ['PENDING', 0]);
        await s.tick({ now: s.minutesLater(315) });
        assert.equal((await s.rowOf(people.bob.id))?.status, 'SENT');
      },
    );
    await t.test(
      'turned off during a 429 wait: nothing more is sent, the batch goes back',
      async () => {
        await s.resetRow(people.bob.id);
        let requests = 0;
        await s.tick({
          now: s.minutesLater(320),
          sendBatch: (emails, options) =>
            s.usesend.sendBatch(emails, {
              ...options,
              apiKey: 'k',
              fetch: async () => {
                requests += 1;
                return new Response('{}', { status: 429, headers: { 'Retry-After': '1' } });
              },
              sleep: async () => {
                await s.setSwitch('false');
              },
            }),
        });
        assert.equal(requests, 1);
        const row = await s.rowOf(people.bob.id);
        assert.deepEqual([row?.status, row?.attempts], ['PENDING', 0]);
        await s.setSwitch('true');
      },
    );

    await t.test('a crash while recording a failed batch still leaves it paused', async () => {
      await s.resetRow(people.bob.id);
      const { monthlySummaryEmail } = s.db;
      const updateMany = monthlySummaryEmail.updateMany.bind(monthlySummaryEmail);
      const alerts = s.notified.length;
      await assert.rejects(
        s.tick({
          now: s.minutesLater(330),
          sendBatch: async () => {
            s.db.monthlySummaryEmail.updateMany = (() => {
              throw new Error('crashed');
            }) as unknown as typeof updateMany;
            return { kind: 'failed', status: 403, code: 'FORBIDDEN' };
          },
        }),
      );
      s.db.monthlySummaryEmail.updateMany = updateMany;
      assert.equal((await s.rowOf(people.bob.id))?.status, 'SENDING');
      assert.equal((await s.tick({ now: s.minutesLater(340) })).skipped, 'paused');
      assert.equal(s.notified.length, alerts + 1);
      assert.match(s.notified.at(-1)!, /paused: .*1 failed/);
    });

    await t.test('a bad batch is alerted even if already paused, retrying the post', async () => {
      await s.resume();
      await s.resetRow(people.ivy.id);
      const posts: string[] = [];
      await s.tick({
        now: s.minutesLater(350),
        sendBatch: async () => {
          // Another instance paused while this batch was on its way.
          await s.db.appMetadata.create({
            data: { key: 'monthly_summary_paused', value: 'earlier' },
          });
          return { kind: 'failed', status: 403, code: 'FORBIDDEN' };
        },
        // Discord refuses the first post.
        notify: async (message) => 1 < posts.push(message),
      });
      assert.equal(posts.length, 2);
      assert.match(posts[1]!, /paused: .*failed FORBIDDEN\/403/);
      const paused = await s.db.appMetadata.findUnique({
        where: { key: 'monthly_summary_paused' },
      });
      assert.equal(paused?.value, 'earlier');
    });

    await t.test('the window closing with people left is reported once, never sent', async () => {
      // Bob is still SENDING from the crash above, and Ivy never got her turn.
      await s.resetRow(people.ivy.id);
      await s.db.appMetadata.deleteMany({ where: { key: 'monthly_summary_reported_month' } });
      const before = s.mine().length;
      const alerts = s.notified.length;
      const dayNine = s.minutesLater(7 * 24 * 60);

      // Claimed within the lease (`updatedAt` is the real time): it might still be going out.
      await s.db.monthlySummaryEmail.updateMany({
        where: { userId: people.bob.id },
        data: { updatedAt: dayNine },
      });
      await s.tick({ now: dayNine });
      assert.equal(s.notified.length, alerts);

      await s.tick({ now: s.minutesLater(7 * 24 * 60 + 20) });
      await s.tick({ now: s.minutesLater(7 * 24 * 60 + 40) });
      assert.equal(s.notified.length, alerts + 1);
      assert.match(s.notified.at(-1)!, /window closed with 1 pending and 0 failed/);
      assert.match(s.notified.at(-1)!, / 1 interrupted/);
      assert.equal(s.mine().length, before);
      assert.equal((await s.rowOf(people.bob.id))?.status, 'SENDING');
    });

    await t.test('a test send is the real email to one address, and writes nothing', async () => {
      const state = async () => [
        await s.db.monthlySummaryEmail.findMany({ orderBy: { userId: 'asc' } }),
        await s.db.appMetadata.findMany({ orderBy: { key: 'asc' } }),
      ];
      const before = await state();
      const emails: OutgoingEmail[] = [];
      await s.runner.sendTestSummary({
        userId: people.alice.id,
        to: 'owner@test.splitpro.app',
        month: s.summaryMonth,
        appUrl: 'https://splitpro.app',
        secret: SECRET,
        from: SENDER,
        sendBatch: async (batch) => {
          emails.push(...batch);
          return { kind: 'sent', emailIds: ['email-1'] };
        },
      });
      // What Alice got from the runner, except for the address.
      const real = s.mine().find((mail) => mail.to === people.alice.email)!;
      assert.deepEqual(emails, [{ ...real, to: 'owner@test.splitpro.app' }]);
      assert.deepEqual(await state(), before);
    });

    await t.test('only a POST with a valid link unsubscribes', async () => {
      const { alice, bob } = people;
      const link = (id: number, signedFor = id) => ({
        u: String(id),
        t: s.signUnsubscribeToken(signedFor, SECRET),
      });
      const page = (id: number) => `/unsubscribe?u=${id}&t=${link(id).t}`;
      const oneClick = { 'List-Unsubscribe': 'One-Click' };

      // Link scanners open every link: a GET only leads to the confirm page.
      assert.deepEqual(await s.callUnsubscribe('GET', link(alice.id)), {
        status: 303,
        location: page(alice.id),
      });
      // Someone else's token, a made-up one, or none.
      for (const query of [
        link(alice.id, bob.id),
        { u: String(alice.id), t: 'A'.repeat(43) },
        { u: String(alice.id) },
      ]) {
        assert.equal((await s.callUnsubscribe('POST', query, oneClick)).status, 400);
      }
      assert.equal(await s.isSubscribed(alice.id), true);

      assert.equal((await s.callUnsubscribe('POST', link(alice.id), oneClick)).status, 200);
      assert.equal(await s.isSubscribed(alice.id), false);
      assert.equal(await s.isSubscribed(bob.id), true);

      assert.deepEqual(await s.callUnsubscribe('POST', link(bob.id), { from: 'page' }), {
        status: 303,
        location: `${page(bob.id)}&done=1`,
      });
      assert.equal(await s.isSubscribed(bob.id), false);
    });
  } finally {
    await s.cleanup();
    await s.db.$disconnect();
  }
});
