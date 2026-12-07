/**
 * "Paid by: multiple people" end to end on the web: the add form's store builds the request, the
 * real tRPC routers save it with the header the web client sends, and after every step the
 * balances are what the expenses say (checked by the reconciler and by a ledger of the nets).
 * Covers a group and a personal expense: create, rename, change payers and amount, back to one
 * payer and to several again, delete.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SplitType, type User } from '@prisma/client';

const databaseUrl = process.env.TEST_DATABASE_URL;

void test(
  'several payers through the web form, the API and the balances',
  { skip: !databaseUrl },
  async () => {
    assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
    process.env.DATABASE_URL = databaseUrl;
    process.env.SKIP_ENV_VALIDATION = '1';

    const [
      { db },
      { appRouter },
      { reconcileBalances },
      store,
      { parseClientFeatures, CLIENT_FEATURES_HEADER },
      { CLIENT_FEATURE_HEADERS },
      { getPayerDraftStatus, getPayersDifference },
      { toInteger },
      { InvalidExpenseError },
      { getNetWithFriend, getNetShareLabel },
      { toFriendCsvRow },
    ] = await Promise.all([
      import('~/server/db'),
      import('~/server/api/root'),
      import('~/scripts/balanceReconcile'),
      import('~/store/addStore'),
      import('~/utils/multiPayer'),
      import('~/utils/api'),
      import('~/utils/payerDraft'),
      import('~/utils/numbers'),
      import('~/utils/splits'),
      import('~/utils/expenseLabels'),
      import('~/utils/friendExport'),
    ]);
    const { useAddExpenseStore, getEditFormState, getExpenseToSave } = store;
    const actions = () => useAddExpenseStore.getState().actions;

    const suffix = `${Date.now()}-${Math.random()}`;
    const people: User[] = [];
    for (const name of ['Ana', 'Ben', 'Cy', 'Dee']) {
      people.push(
        await db.user.create({
          data: { email: `${name.toLowerCase()}-${suffix}@example.com`, name },
        }),
      );
    }
    const [ana, ben, cy, dee] = people as [User, User, User, User];
    const ids = new Set(people.map((p) => p.id));
    const group = await db.group.create({
      data: { name: 'Trip', publicId: `trip-${suffix}`, userId: ana.id },
    });
    await db.groupUser.createMany({
      data: people.map((p) => ({ groupId: group.id, userId: p.id })),
    });

    // Exactly the features the web client sends with every request.
    const web = (user: User) =>
      appRouter.createCaller({
        db,
        ip: 'test',
        clientFeatures: parseClientFeatures(CLIENT_FEATURE_HEADERS[CLIENT_FEATURES_HEADER]),
        session: {
          expires: new Date(Date.now() + 60_000).toISOString(),
          user: { id: user.id, name: user.name, email: user.email, currency: 'USD' },
        },
      } as never);

    /** Opens the add form as `user`, like /add with these people, an amount and a name. */
    const newForm = (user: User, participants: User[], amount: number, name: string) => {
      actions().setCurrentUser(user);
      actions().resetState();
      actions().setParticipants(participants);
      actions().setAmount(amount);
      actions().setDescription(name);
    };

    /** Types amounts into the payers sheet and presses Done, which only works when exact. */
    const typePayers = (typed: Record<number, string>) => {
      const state = useAddExpenseStore.getState();
      const status = getPayerDraftStatus(
        toInteger(state.amount),
        typed,
        state.participants.map((p) => p.id),
      );
      assert.ok(status.isExact, `Done stays disabled: ${JSON.stringify(status)}`);
      actions().setPayers(status.payers);
    };

    /** Presses Save: what AddExpensePage sends, through the group or personal router. */
    const save = async (user: User, expenseId?: string) => {
      const state = useAddExpenseStore.getState();
      assert.equal(getPayersDifference(toInteger(state.amount), state.payers), 0);
      const toSave = getExpenseToSave(state);
      const common = {
        name: state.description,
        currency: state.currency,
        amount: state.amount,
        splitType: state.splitType,
        category: state.category,
        expenseId,
        ...toSave,
      };
      const saved = state.group
        ? await web(user).group.addOrEditExpense({ ...common, groupId: state.group.id })
        : await web(user).user.addOrEditExpense(common);
      return (saved as { id: string }).id;
    };

    /** Opens the edit form for a saved expense, as /add?expenseId= does. */
    const editForm = async (user: User, expenseId: string) => {
      const expense = await web(user).user.getExpenseDetails({ expenseId });
      actions().setCurrentUser(user);
      actions().resetState();
      useAddExpenseStore.setState(getEditFormState(expense));
    };

    const rowsOf = async (expenseId: string) =>
      (
        await db.expenseParticipant.findMany({ where: { expenseId }, orderBy: { userId: 'asc' } })
      ).map((row): [number, number, number | null] => [row.userId, row.amount, row.paid]);

    /** Every balance of these people is exactly what their live expenses add up to. */
    const assertBalances = async () => {
      const [report, expenses, balances, groupBalances] = await Promise.all([
        reconcileBalances(db, { limit: null }),
        db.expense.findMany({
          where: { deletedAt: null, expenseParticipants: { some: { userId: { in: [...ids] } } } },
          include: { expenseParticipants: true },
        }),
        db.balance.findMany({ where: { userId: { in: [...ids] } } }),
        db.groupBalance.findMany({ where: { groupId: group.id } }),
      ]);
      const touches = (row: { userId: number; friendId: number }) =>
        ids.has(row.userId) || ids.has(row.friendId);
      const ours = new Set(expenses.map((e) => e.id));
      assert.equal(report.payerChecks, true);
      assert.deepEqual(report.mismatches.filter(touches), []);
      assert.deepEqual(report.unmirrored.filter(touches), []);
      assert.deepEqual(
        report.expensesNotAddingUpToZero.filter((id) => ours.has(id)),
        [],
      );
      assert.deepEqual(
        report.invalidMultiPayerExpenses.filter((e) => ours.has(e.expenseId)),
        [],
      );

      // Each person's total balance moves by exactly their net on every expense.
      const nets = new Map<number, number>();
      expenses.forEach((e) =>
        e.expenseParticipants.forEach((p) =>
          nets.set(p.userId, (nets.get(p.userId) ?? 0) + p.amount),
        ),
      );
      people.forEach((p) => {
        const total = balances
          .filter((b) => b.userId === p.id)
          .reduce((sum, b) => sum + b.amount, 0);
        assert.equal(total, nets.get(p.id) ?? 0, `${p.name}'s balance`);
      });
      const groupNets = new Map<number, number>();
      expenses
        .filter((e) => e.groupId === group.id)
        .forEach((e) =>
          e.expenseParticipants.forEach((p) =>
            groupNets.set(p.userId, (groupNets.get(p.userId) ?? 0) + p.amount),
          ),
        );
      // What every friend page and its CSV say each pair owes is the stored balance, whoever paid.
      for (const viewer of people) {
        for (const friend of people.filter((p) => p.id !== viewer.id)) {
          const listed = await web(viewer).user.getExpensesWithFriend({ friendId: friend.id });
          const stored =
            balances.find((b) => b.userId === viewer.id && b.friendId === friend.id)?.amount ?? 0;
          const net = listed.reduce((sum, e) => sum + getNetWithFriend(e, viewer.id, friend.id), 0);
          assert.equal(net, stored, `${viewer.name} with ${friend.name}`);
          const csv = listed.reduce((sum, e) => {
            const [lent, owe] = toFriendCsvRow(e, viewer.id, friend.id, friend.name ?? '')
              .slice(7, 9)
              .map((cell) => toInteger(Number(String(cell).replace(/,/g, ''))));
            return sum + lent! - owe!;
          }, 0);
          assert.equal(csv, stored, `${viewer.name}'s CSV with ${friend.name}`);
        }
      }
      people.forEach((p) => {
        const total = groupBalances
          .filter((b) => b.userId === p.id)
          .reduce((sum, b) => sum + b.amount, 0);
        assert.equal(total, groupNets.get(p.id) ?? 0, `${p.name}'s group balance`);
      });
    };

    try {
      // ---- Group dinner 120: Ana paid 80, Ben 40, split equally among four ----
      newForm(ana, people, 120, 'Dinner');
      actions().setGroup(group);
      typePayers({ [ana.id]: '80', [ben.id]: '40,00' });
      const dinnerId = await save(ana);
      assert.deepEqual(await rowsOf(dinnerId), [
        [ana.id, 5_000, 8_000],
        [ben.id, 1_000, 4_000],
        [cy.id, -3_000, 0],
        [dee.id, -3_000, 0],
      ]);
      assert.equal(
        (await db.expense.findUniqueOrThrow({ where: { id: dinnerId } })).paidBy,
        ana.id,
      );
      await assertBalances();

      // Every list names both payers.
      const details = await web(cy).group.getExpenseDetails({
        groupId: group.id,
        expenseId: dinnerId,
      });
      assert.deepEqual(
        details.expenseParticipants.filter((p) => p.paid).map((p) => [p.userId, p.paid]),
        [
          [ana.id, 8_000],
          [ben.id, 4_000],
        ].sort((a, b) => a[0]! - b[0]!),
      );
      const activity = await web(cy).user.getAllExpenses();
      const dinnerActivity = activity.find((row) => row.expenseId === dinnerId)!;
      assert.deepEqual(dinnerActivity.expense.payers?.map((p) => [p.user.name, p.paid]).sort(), [
        ['Ana', 8_000],
        ['Ben', 4_000],
        ['Cy', 0],
        ['Dee', 0],
      ]);
      const withAna = await web(cy).user.getExpensesWithFriend({ friendId: ana.id });
      const dinnerWithAna = withAna.find((e) => e.id === dinnerId)!;
      // Only Cy's and Ana's rows, but every payer is named.
      assert.equal(dinnerWithAna.expenseParticipants.length, 2);
      assert.ok(dinnerWithAna.payers?.some((p) => p.userId === ben.id && 4_000 === p.paid));
      // Ben paid less than Ana but is owed by her: lent, on his friend page, CSV and activity.
      const benWithAna = (await web(ben).user.getExpensesWithFriend({ friendId: ana.id })).find(
        (e) => e.id === dinnerId,
      )!;
      assert.equal(getNetShareLabel(getNetWithFriend(benWithAna, ben.id, ana.id)).kind, 'lent');
      assert.deepEqual(toFriendCsvRow(benWithAna, ben.id, ana.id, 'Ana').slice(7), ['10.00', 0, 0]);
      const benActivity = (await web(ben).user.getAllExpenses()).find(
        (row) => row.expenseId === dinnerId,
      )!;
      assert.equal(getNetShareLabel(benActivity.amount).kind, 'lent');
      assert.equal(benActivity.amount, 1_000);

      // ---- Renaming keeps every cent and who paid what ----
      await editForm(ben, dinnerId);
      actions().setDescription('Team dinner');
      const before = await rowsOf(dinnerId);
      await save(ben, dinnerId);
      assert.deepEqual(await rowsOf(dinnerId), before);
      assert.equal(
        (await db.expense.findUniqueOrThrow({ where: { id: dinnerId } })).name,
        'Team dinner',
      );
      await assertBalances();

      // ---- The total changes: the paid amounts must be fixed before saving ----
      await editForm(ana, dinnerId);
      actions().setAmount(150);
      assert.notEqual(
        getPayersDifference(
          toInteger(useAddExpenseStore.getState().amount),
          useAddExpenseStore.getState().payers,
        ),
        0,
      );
      assert.throws(() => getExpenseToSave(useAddExpenseStore.getState()), InvalidExpenseError);
      // Three payers now, Ben the most: he becomes the primary payer.
      typePayers({ [ana.id]: '20', [ben.id]: '90.01', [cy.id]: '39.99' });
      await save(ana, dinnerId);
      assert.deepEqual(await rowsOf(dinnerId), [
        [ana.id, -1_750, 2_000],
        [ben.id, 5_251, 9_001],
        [cy.id, 249, 3_999],
        [dee.id, -3_750, 0],
      ]);
      assert.equal(
        (await db.expense.findUniqueOrThrow({ where: { id: dinnerId } })).paidBy,
        ben.id,
      );
      await assertBalances();

      // ---- Back to one payer: the paid amounts are cleared ----
      await editForm(cy, dinnerId);
      actions().setPaidBy(dee);
      await save(cy, dinnerId);
      assert.deepEqual(await rowsOf(dinnerId), [
        [ana.id, -3_750, null],
        [ben.id, -3_750, null],
        [cy.id, -3_750, null],
        [dee.id, 11_250, null],
      ]);
      await assertBalances();

      // ---- And several payers again, with a refund-free uneven split ----
      await editForm(dee, dinnerId);
      actions().setSplitType(SplitType.SHARE);
      useAddExpenseStore
        .getState()
        .participants.forEach((p, index) =>
          actions().addOrUpdateParticipant({ ...p, splitShare: index + 1 }),
        );
      typePayers({ [cy.id]: '75', [dee.id]: '75' });
      await save(dee, dinnerId);
      const reSplit = await rowsOf(dinnerId);
      assert.equal(
        reSplit.reduce((sum, [, amount]) => sum + amount, 0),
        0,
      );
      assert.equal(
        reSplit.reduce((sum, [, , paid]) => sum + (paid ?? 0), 0),
        15_000,
      );
      await assertBalances();

      // ---- A personal expense (no group) among three, refunded ----
      newForm(ben, [ben, cy, dee], -45.5, 'Refund');
      typePayers({ [cy.id]: '30.5', [dee.id]: '15' });
      const refundId = await save(ben);
      const refundRows = await rowsOf(refundId);
      assert.deepEqual(
        refundRows.map(([userId, , paid]) => [userId, paid]),
        [
          [ben.id, 0],
          [cy.id, -3_050],
          [dee.id, -1_500],
        ].sort((a, b) => a[0]! - b[0]!),
      );
      assert.equal(
        refundRows.reduce((sum, [, amount]) => sum + amount, 0),
        0,
      );
      await assertBalances();

      // ---- Deleting both puts every balance back ----
      await web(ana).user.deleteExpense({ expenseId: dinnerId });
      await assertBalances();
      await web(ben).user.deleteExpense({ expenseId: refundId });
      await assertBalances();
      const left = await db.balance.findMany({ where: { userId: { in: [...ids] } } });
      assert.ok(
        left.every((b) => 0 === b.amount),
        JSON.stringify(left),
      );
    } finally {
      actions().resetState();
    }
  },
);
