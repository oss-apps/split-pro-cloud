/**
 * Which expenses are listed between two people: the friend page and the public API's friend_id
 * filter must agree, also when several people paid or the payer isn't in the expense.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { setupPublicApi } from './helpers/publicApi';

void test(
  'the friend page and the API list the expenses between two people',
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const api = await setupPublicApi();
    const { db } = api;
    const { appRouter } = await import('~/server/api/root');
    const ana = await api.makeUser('Ana');
    const ben = await api.makeUser('Ben');
    const cy = await api.makeUser('Cy');
    await api.befriend(ana.id, ben.id);

    // Rows are [person, net amount, paid]; `paid` only when several people paid.
    type Row = [user: { id: number }, amount: number, paid?: number];
    // prettier-ignore
    const cases: [name: string, payer: { id: number }, rows: Row[], deleted?: boolean][] = [
      ['Ana paid', ana, [[ana, 300], [ben, -300]]],
      ['Ben paid', ben, [[ana, -300], [ben, 300]]],
      ['Ana paid, not in it', ana, [[ben, -600]]],
      ['Ben paid, not in it', ben, [[ana, -600]]],
      ['Cy paid', cy, [[ana, -200], [ben, -200], [cy, 400]]],
      ['Without Ben', ana, [[ana, 300], [cy, -300]]],
      ['Deleted', ana, [[ana, 300], [ben, -300]], true],
      ['Ben and Cy paid', cy, [[ana, -200, 0], [ben, 50, 250], [cy, 150, 350]]],
      ['Ana and Ben paid, only Cy owes', ana, [[ana, 100, 300], [ben, 100, 300], [cy, -200, 0]]],
      ['Ana and Cy paid, without Ben', ana, [[ana, 100, 400], [cy, -100, 200]]],
      ['Ben and Cy paid, deleted', cy, [[ana, -200, 0], [ben, 50, 250], [cy, 150, 350]], true],
    ];
    for (const [index, [name, payer, rows, deleted]] of cases.entries()) {
      const date = new Date(Date.UTC(2026, 0, index + 1));
      await db.expense.create({
        data: {
          name,
          category: 'food',
          amount: 600,
          currency: 'USD',
          paidBy: payer.id,
          addedBy: payer.id,
          expenseDate: date,
          ...(deleted ? { deletedAt: date, deletedBy: payer.id } : {}),
          expenseParticipants: {
            create: rows.map(([user, amount, paid]) => ({ userId: user.id, amount, paid })),
          },
        },
      });
    }

    const expected = [
      'Ben and Cy paid',
      'Ben paid, not in it',
      'Ana paid, not in it',
      'Ben paid',
      'Ana paid',
    ];
    for (const [user, friend] of [
      [ana, ben],
      [ben, ana],
    ] as const) {
      const page = await appRouter
        .createCaller({
          db,
          ip: 'test',
          clientFeatures: [],
          session: { expires: '2099-01-01', user: { ...user, currency: 'USD' } },
        } as never)
        .user.getExpensesWithFriend({ friendId: friend.id });
      assert.deepEqual(
        page.map((expense) => expense.name),
        expected,
      );
      assert.deepEqual(
        page.map((expense) => expense.payers?.map((payer) => payer.userId).sort() ?? null),
        [[ana.id, ben.id, cy.id].sort(), null, null, null, null],
      );

      const { key } = await api.makeKey(user.id);
      const listed = await api.callRest(key, 'GET', `/expenses?friend_id=${friend.id}`);
      assert.deepEqual(
        (listed.body as { expenses: { name: string }[] }).expenses.map((expense) => expense.name),
        expected,
      );
    }
  },
);
