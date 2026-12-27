/** What an expense shows from the lists in memory until its details load. */
import assert from 'node:assert/strict';
import { it } from 'node:test';

import { type ExpenseLists, getListedExpense, inShownOrder } from './listedExpense';

const OLD = new Date('2026-01-01');
const NEW = new Date('2026-01-02');
const person = (id: number, image?: string | null) => ({
  id,
  name: `Person ${id}`,
  email: null,
  ...(undefined === image ? {} : { image }),
});
const share = (userId: number, paid: number | null = null) => ({
  userId,
  paid,
  amount: 1,
  user: person(userId),
});

/** Only the fields that matter here: the rest is copied as it is. */
const lists = (partial: object) =>
  ({
    activity: undefined,
    group: undefined,
    friends: [],
    groupDetails: undefined,
    ...partial,
  }) as unknown as ExpenseLists;

const activity = { name: 'From activity', updatedAt: OLD, payers: null };
const group = { name: 'From group', updatedAt: OLD, expenseParticipants: [share(2), share(1)] };
const groupDetails = { id: 7, name: 'Trip', groupUsers: [{ user: person(1, 'photo') }] };

it("shows everyone's share from the group's list", () => {
  const listed = getListedExpense(lists({ activity, group, groupDetails }));
  assert.equal(listed?.name, 'From group');
  assert.equal(listed?.group?.name, 'Trip');
  assert.deepEqual(
    listed?.expenseParticipants?.map(({ user }) => [user.id, user.image]),
    // Person 2 left the group: whether they have a photo isn't known.
    [
      [2, undefined],
      [1, 'photo'],
    ],
  );
});

it("leaves the shares out when Activity doesn't have everyone's", () => {
  assert.equal(getListedExpense(lists({ activity }))?.expenseParticipants, null);

  const payers = [share(2, 5), share(1, 5), share(3, 0)];
  const several = getListedExpense(lists({ activity: { ...activity, payers } }));
  assert.deepEqual(
    several?.expenseParticipants?.map(({ user }) => user.id),
    [2, 1, 3],
  );
});

it('never shows a version older than one another list has', () => {
  const newer = { ...activity, updatedAt: NEW };
  assert.equal(
    getListedExpense(lists({ activity: newer, group, groupDetails }))?.name,
    'From activity',
  );
  assert.equal(getListedExpense(lists({ activity, friends: [{ updatedAt: NEW }] })), undefined);
});

it('shows nothing when no list has the expense, or the group has no name yet', () => {
  assert.equal(getListedExpense(lists({})), undefined);
  assert.equal(getListedExpense(lists({ group })), undefined);
});

it('keeps people where they were when the details arrive in another order', () => {
  const details = [share(1), share(2), share(3)];
  const order = (shown: { userId: number }[] | null | undefined) =>
    inShownOrder(details, shown).map(({ userId }) => userId);

  // Person 1 was added since.
  assert.deepEqual(order([share(3), share(2)]), [3, 2, 1]);
  assert.deepEqual(order(null), [1, 2, 3]);
  assert.deepEqual(order(undefined), [1, 2, 3]);
});
