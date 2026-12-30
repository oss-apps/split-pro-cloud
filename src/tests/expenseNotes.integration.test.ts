/** Notes on an expense: who can read, add and delete them, and when they are read-only. */
import assert from 'node:assert/strict';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;

type Person = { id: number; name: string | null; email: string | null };

const setup = async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';
  process.env.NEXTAUTH_SECRET ??= 'expense-notes-test-secret';
  const [{ db }, { appRouter }] = await Promise.all([
    import('~/server/db'),
    import('~/server/api/root'),
  ]);
  const suffix = `${Date.now()}-${Math.random()}`;
  const createUser = (name: string) =>
    db.user.create({ data: { email: `${name.toLowerCase()}-${suffix}@example.com`, name } });
  // Ana and Ben share the expenses. Cy is only in the group, Dee knows nobody.
  const ana = await createUser('Ana');
  const ben = await createUser('Ben');
  const cy = await createUser('Cy');
  const dee = await createUser('Dee');
  await db.friendship.create({ data: { userId: ana.id, friendId: ben.id } });
  const group = await db.group.create({
    data: {
      name: 'Trip',
      publicId: `trip-${suffix}`,
      userId: ana.id,
      groupUsers: { create: [ana, ben, cy].map(({ id }) => ({ userId: id })) },
    },
  });
  const as = (user: Person) =>
    appRouter.createCaller({
      db,
      ip: 'test',
      session: {
        expires: new Date(Date.now() + 60_000).toISOString(),
        user: { id: user.id, name: user.name, email: user.email, currency: 'USD' },
      },
    });
  const dinner = {
    name: 'Dinner',
    category: 'food',
    amount: 40,
    currency: 'USD',
    splitType: 'EQUAL' as const,
    paidBy: ana.id,
    participants: [
      { userId: ana.id, amount: 20 },
      { userId: ben.id, amount: -20 },
    ],
  };
  const { id: groupExpense } = await as(ana).group.addOrEditExpense({
    ...dinner,
    groupId: group.id,
  });
  const { id: friendExpense } = await as(ana).user.addOrEditExpense(dinner);
  const add = (user: Person, expenseId: string, note = 'Hello') =>
    as(user).user.addExpenseNote({ expenseId, note });
  const read = async (user: Person, expenseId: string) =>
    (await as(user).user.getExpenseDetails({ expenseId })).expenseNotes.map((row) => row.note);
  return { db, ana, ben, cy, dee, group, as, groupExpense, friendExpense, add, read };
};

void test('expense notes', { skip: !databaseUrl }, async (t) => {
  const { db, ana, ben, cy, dee, group, as, groupExpense, friendExpense, add, read } =
    await setup();

  await t.test(
    'people in the expense add notes, shown oldest first with their author',
    async () => {
      await add(ana, friendExpense, '  First\nline  ');
      await add(ben, friendExpense, 'Second');
      const { expenseNotes, canAddNote } = await as(ben).user.getExpenseDetails({
        expenseId: friendExpense,
      });
      assert.deepEqual(
        expenseNotes.map(({ note, createdBy }) => [note, createdBy.id, createdBy.name]),
        [
          ['First\nline', ana.id, 'Ana'],
          ['Second', ben.id, 'Ben'],
        ],
      );
      assert.equal(canAddNote, true);
    },
  );

  await t.test('someone who cannot see the expense cannot read or add', async () => {
    for (const expenseId of [groupExpense, friendExpense]) {
      await assert.rejects(read(dee, expenseId), { code: 'NOT_FOUND' });
      await assert.rejects(add(dee, expenseId), { code: 'FORBIDDEN' });
    }
    await assert.rejects(add(dee, 'missing'), { code: 'FORBIDDEN' });
  });

  await t.test('a group member who is not in the expense only reads', async () => {
    await add(ana, groupExpense);
    const input = { groupId: group.id, expenseId: groupExpense };
    const details = await as(cy).group.getExpenseDetails(input);
    assert.deepEqual(
      details.expenseNotes.map((row) => [row.note, row.createdBy.name]),
      [['Hello', 'Ana']],
    );
    assert.equal(details.canAddNote, false);
    assert.equal((await as(ben).group.getExpenseDetails(input)).canAddNote, true);
    await assert.rejects(add(cy, groupExpense), { code: 'FORBIDDEN' });
  });

  await t.test('someone who left the group still reads, but changes nothing', async () => {
    const { id: noteId } = await add(ben, groupExpense, 'Mine');
    const membership = { groupId_userId: { groupId: group.id, userId: ben.id } };
    await db.groupUser.delete({ where: membership });
    const details = await as(ben).user.getExpenseDetails({ expenseId: groupExpense });
    assert.equal(details.expenseNotes.at(-1)?.note, 'Mine');
    assert.equal(details.canAddNote, false);
    await assert.rejects(add(ben, groupExpense), { code: 'FORBIDDEN' });
    await assert.rejects(as(ben).user.deleteExpenseNote({ noteId }), { code: 'FORBIDDEN' });
    await db.groupUser.create({ data: membership.groupId_userId });
    await as(ben).user.deleteExpenseNote({ noteId });
  });

  await t.test('notes are trimmed, not empty, and at most 500 characters', async () => {
    await assert.rejects(add(ana, groupExpense, ' \n '), { code: 'BAD_REQUEST' });
    await assert.rejects(add(ana, groupExpense, 'a'.repeat(501)), { code: 'BAD_REQUEST' });
    await add(ana, groupExpense, ` ${'a'.repeat(500)} `);
    assert.equal((await read(ana, groupExpense)).at(-1)?.length, 500);
  });

  await t.test('only the author deletes a note', async () => {
    const { id: noteId } = await add(ana, friendExpense, 'Oops');
    for (const user of [ben, dee]) {
      await assert.rejects(as(user).user.deleteExpenseNote({ noteId }), { code: 'NOT_FOUND' });
    }
    assert.ok((await read(ben, friendExpense)).includes('Oops'));
    await as(ana).user.deleteExpenseNote({ noteId });
    assert.ok(!(await read(ben, friendExpense)).includes('Oops'));
  });

  await t.test('60 notes an hour per person', async () => {
    const key = `expense-note-add:1h:${ben.id}`;
    await db.rateLimit.update({ where: { key }, data: { count: 59 } });
    await add(ben, friendExpense, 'Last one');
    await assert.rejects(add(ben, friendExpense, 'One more'), { code: 'TOO_MANY_REQUESTS' });
    assert.equal((await read(ben, friendExpense)).at(-1), 'Last one');
    await add(ana, friendExpense, 'Not me');
  });

  await t.test('an archived group is read-only', async () => {
    const { id: noteId } = await add(ana, groupExpense, 'Before');
    await db.group.update({ where: { id: group.id }, data: { archivedAt: new Date() } });
    const archived = { code: 'BAD_REQUEST', message: /archived/ };
    await assert.rejects(add(ana, groupExpense), archived);
    await assert.rejects(as(ana).user.deleteExpenseNote({ noteId }), archived);
    const details = await as(ana).user.getExpenseDetails({ expenseId: groupExpense });
    assert.equal(details.expenseNotes.at(-1)?.note, 'Before');
    assert.equal(details.canAddNote, false);
    await db.group.update({ where: { id: group.id }, data: { archivedAt: null } });
  });

  await t.test('a deleted expense keeps its notes, read-only', async () => {
    const { id: noteId } = await add(ana, groupExpense, 'Last');
    await as(ana).user.deleteExpense({ expenseId: groupExpense });
    const deleted = { code: 'BAD_REQUEST', message: /Deleted/ };
    await assert.rejects(add(ana, groupExpense), deleted);
    await assert.rejects(as(ana).user.deleteExpenseNote({ noteId }), deleted);
    const details = await as(ben).user.getExpenseDetails({ expenseId: groupExpense });
    assert.equal(details.expenseNotes.at(-1)?.note, 'Last');
    assert.equal(details.canAddNote, false);
  });
});
