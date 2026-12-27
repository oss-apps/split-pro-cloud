/**
 * In the app and on the web, an expense outside a group needs someone besides you. Saving one with
 * only yourself used to succeed silently, and doing it in an edit erased what the friend owed.
 * The public API still takes them: its clients log expenses of their own on purpose.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type ApiExpense } from '~/server/api/public/serialize';
import { setupPublicApi } from './helpers/publicApi';

void test(
  'an expense with only you is refused outside a group in the app, not in groups or the API',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const { db, suffix, makeUser, befriend, makeKey, callRest } = await setupPublicApi();
    const [{ appRouter }, { NO_OTHER_PERSON_MESSAGE }] = await Promise.all([
      import('~/server/api/root'),
      import('~/utils/splits'),
    ]);
    const me = await makeUser('Ana');
    const friend = await makeUser('Ben');
    await befriend(me.id, friend.id);
    const group = await db.group.create({
      data: {
        name: 'Just me',
        publicId: `solo-${suffix}`,
        userId: me.id,
        groupUsers: { create: { userId: me.id } },
      },
    });
    const { key } = await makeKey(me.id);
    const web = appRouter.createCaller({
      db,
      ip: 'test',
      session: {
        expires: new Date(Date.now() + 60_000).toISOString(),
        user: { id: me.id, name: me.name, email: me.email, currency: 'USD' },
      },
    });

    const input = {
      name: 'Dinner',
      category: 'general',
      amount: 40,
      splitType: 'EQUAL' as const,
      currency: 'USD',
      paidBy: me.id,
    };
    const onlyMe = [{ userId: me.id, amount: 0 }];
    const both = [
      { userId: me.id, amount: 20 },
      { userId: friend.id, amount: -20 },
    ];
    const isRefused = { code: 'BAD_REQUEST', message: NO_OTHER_PERSON_MESSAGE };
    const friendOwes = async () =>
      (
        await db.balance.findUniqueOrThrow({
          where: {
            userId_currency_friendId: { userId: me.id, currency: 'USD', friendId: friend.id },
          },
        })
      ).amount;
    const apiBody = (participants: number[], extra = {}) => ({
      amount: '40.00',
      split: { type: 'equal', participants: participants.map((user_id) => ({ user_id })) },
      ...extra,
    });

    try {
      const saved = await web.user.addOrEditExpense({ ...input, participants: both });
      assert.ok(saved);

      await t.test('web: adding one, or removing the last friend in an edit', async () => {
        await assert.rejects(
          web.user.addOrEditExpense({ ...input, participants: onlyMe }),
          isRefused,
        );
        await assert.rejects(
          web.user.addOrEditExpense({ ...input, participants: onlyMe, expenseId: saved.id }),
          isRefused,
        );
      });

      assert.equal(await friendOwes(), 2000);
      assert.equal(await db.expense.count({ where: { addedBy: me.id } }), 1);

      await t.test('in a group it still saves, from the web and the API', async () => {
        assert.ok(
          await web.group.addOrEditExpense({ ...input, participants: onlyMe, groupId: group.id }),
        );
        const response = await callRest(key, 'POST', '/expenses', {
          ...apiBody([me.id], { name: 'Tickets', currency: 'USD' }),
          group_id: group.id,
        });
        assert.equal(response.status, 201);
        const { expense } = response.body as { expense: ApiExpense };
        assert.equal(expense.participants.length, 1);
      });

      await t.test('one saved before this can still be renamed, not change its money', async () => {
        const old = await db.expense.create({
          data: {
            ...input,
            amount: 4000,
            addedBy: me.id,
            expenseParticipants: { create: onlyMe },
          },
        });
        const edit = { ...input, participants: onlyMe, expenseId: old.id };
        await web.user.addOrEditExpense({ ...edit, name: 'Lunch' });
        const renamed = await db.expense.findUniqueOrThrow({ where: { id: old.id } });
        assert.equal(renamed.name, 'Lunch');
        await assert.rejects(web.user.addOrEditExpense({ ...edit, amount: 50 }), isRefused);
      });

      await t.test('public API: preview, create and edit still take one person', async () => {
        const create = apiBody([me.id], { name: 'Book', currency: 'USD' });
        const save = async (method: string, path: string, body: unknown, status: number) => {
          const response = await callRest(key, method, path, body);
          assert.equal(response.status, status, JSON.stringify(response.body));
          return response.body as { expense: ApiExpense };
        };
        await save('POST', '/expenses/preview', create, 200);
        const { expense } = await save('POST', '/expenses', create, 201);
        assert.equal(expense.participants.length, 1);
        const path = `/expenses/${expense.id}`;
        const edited = await save('PATCH', path, { ...apiBody([me.id]), amount: '50.00' }, 200);
        assert.equal(edited.expense.amount.minor, 5000);
        await save('PATCH', `/expenses/${saved.id}`, apiBody([me.id]), 200);
        assert.equal(await friendOwes(), 0);
      });

      await t.test('a repeating one pauses, unless it came from the API', async () => {
        const [{ createRecurringRule, setRuleTemplate }, { runRecurringTick }] = await Promise.all([
          import('~/server/api/services/recurringService'),
          import('~/server/api/services/recurringRunner'),
        ]);
        const repeat = async (source: string | null) => {
          const expenseDate = new Date(Date.now() - 3 * 86_400_000);
          const ruleId = await db.$transaction(async (tx) => {
            const occurrence = await createRecurringRule(
              tx,
              { groupId: null, expenseDate, splitType: input.splitType },
              { frequency: 'DAILY', timezone: 'UTC' },
              me.id,
            );
            const { id } = await tx.expense.create({
              data: {
                ...input,
                ...occurrence,
                source,
                expenseDate,
                addedBy: me.id,
                expenseParticipants: { create: onlyMe },
              },
            });
            await setRuleTemplate(tx, occurrence.recurringId, id);
            await tx.recurringExpense.update({
              where: { id: occurrence.recurringId },
              data: { nextOccurrenceAt: new Date(0) },
            });
            return occurrence.recurringId;
          });
          // Other test files run ticks too, and a busy one leaves it for the next
          const isHandled = async () => {
            const rule = await db.recurringExpense.findUniqueOrThrow({ where: { id: ruleId } });
            return 0 !== rule.nextOccurrenceAt.getTime() || 'ACTIVE' !== rule.status;
          };
          for (let tries = 0; tries < 5 && !(await isHandled()); tries += 1) {
            await runRecurringTick();
          }
          return {
            ...(await db.recurringExpense.findUniqueOrThrow({ where: { id: ruleId } })),
            added: (await db.expense.count({ where: { recurringId: ruleId } })) - 1,
          };
        };

        const fromApp = await repeat(null);
        assert.equal(fromApp.status, 'PAUSED');
        assert.equal(fromApp.statusReason, NO_OTHER_PERSON_MESSAGE);
        assert.equal(fromApp.added, 0);
        const fromApi = await repeat('oauth');
        assert.equal(fromApi.status, 'ACTIVE');
        assert.ok(0 < fromApi.added);
      });
    } finally {
      await db.group.deleteMany({ where: { id: group.id } });
      await db.expense.deleteMany({ where: { addedBy: me.id } });
      await db.user.deleteMany({ where: { id: { in: [me.id, friend.id] } } });
      await db.$disconnect();
    }
  },
);
