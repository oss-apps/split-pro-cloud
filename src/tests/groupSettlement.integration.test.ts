import assert from 'node:assert/strict';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;

const setup = async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to clean a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';

  const [{ SplitType }, { db }, splitService, { appRouter }] = await Promise.all([
    import('@prisma/client'),
    import('~/server/db'),
    import('~/server/api/services/splitService'),
    import('~/server/api/root'),
  ]);
  const suffix = `${Date.now()}-${Math.random()}`;

  const createUser = (name: string) =>
    db.user.create({ data: { email: `${name.toLowerCase()}-${suffix}@example.com`, name } });

  const createGroup = async (name: string, ownerId: number, memberIds: number[]) => {
    const group = await db.group.create({
      data: { name, publicId: `${name.toLowerCase()}-${suffix}`, userId: ownerId },
    });
    await db.groupUser.createMany({
      data: memberIds.map((userId) => ({ groupId: group.id, userId })),
    });
    return group;
  };

  const callerFor = (user: { id: number; name: string | null; email: string | null }) =>
    appRouter.createCaller({
      db,
      ip: 'test',
      session: {
        expires: new Date(Date.now() + 60_000).toISOString(),
        user: { id: user.id, name: user.name, email: user.email, currency: 'USD' },
      },
    });

  const getBalance = async (userId: number, friendId: number, currency = 'USD') =>
    (
      await db.balance.findUnique({
        where: { userId_currency_friendId: { userId, currency, friendId } },
      })
    )?.amount ?? 0;

  const getGroupBalance = async (
    groupId: number,
    userId: number,
    friendId: number,
    currency = 'USD',
  ) =>
    (
      await db.groupBalance.findUnique({
        where: {
          groupId_currency_firendId_userId: { groupId, currency, userId, firendId: friendId },
        },
      })
    )?.amount ?? 0;

  /** Every Balance and GroupBalance row of these users has an exact mirror. */
  const assertMirrored = async (userIds: number[]) => {
    const [balances, groupBalances] = await Promise.all([
      db.balance.findMany({
        where: { OR: [{ userId: { in: userIds } }, { friendId: { in: userIds } }] },
      }),
      db.groupBalance.findMany({
        where: { OR: [{ userId: { in: userIds } }, { firendId: { in: userIds } }] },
      }),
    ]);
    const balanceAmounts = new Map(
      balances.map((b) => [`${b.currency}:${b.userId}:${b.friendId}`, b.amount]),
    );
    balances.forEach((b) => {
      assert.equal(
        balanceAmounts.get(`${b.currency}:${b.friendId}:${b.userId}`) ?? 0,
        0 - b.amount,
        `Balance ${b.userId}->${b.friendId} is not mirrored`,
      );
    });
    const groupAmounts = new Map(
      groupBalances.map((b) => [`${b.groupId}:${b.currency}:${b.userId}:${b.firendId}`, b.amount]),
    );
    groupBalances.forEach((b) => {
      assert.equal(
        groupAmounts.get(`${b.groupId}:${b.currency}:${b.firendId}:${b.userId}`) ?? 0,
        0 - b.amount,
        `GroupBalance ${b.userId}->${b.firendId} in group ${b.groupId} is not mirrored`,
      );
    });
  };

  const cleanUp = async (groupIds: number[], userIds: number[]) => {
    await db.group.deleteMany({ where: { id: { in: groupIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  };

  return {
    SplitType,
    db,
    ...splitService,
    createUser,
    createGroup,
    callerFor,
    getBalance,
    getGroupBalance,
    assertMirrored,
    cleanUp,
  };
};

void test(
  'explains direct debts, repayments and the imported remainder in exact cents',
  {
    skip: !databaseUrl,
  },
  async () => {
    const {
      createUser,
      createGroup,
      createGroupExpense,
      addUserExpense,
      SplitType,
      callerFor,
      db,
      cleanUp,
    } = await setup();
    const [me, maya, finn, leo] = await Promise.all([
      createUser('Me'),
      createUser('Maya'),
      createUser('Finn'),
      createUser('Leo'),
    ]);
    const ids = [me.id, maya.id, finn.id, leo.id];
    const trip = await createGroup('Trip', me.id, ids);
    try {
      await createGroupExpense(
        trip.id,
        finn.id,
        'Boat',
        'travel',
        120,
        SplitType.EQUAL,
        'EUR',
        [
          { userId: finn.id, amount: 50 },
          { userId: maya.id, amount: 10 },
          { userId: me.id, amount: -30 },
          { userId: leo.id, amount: -30 },
        ],
        me.id,
        new Date(),
        undefined,
        undefined,
        {
          supportsMultiPayer: true,
          payers: [
            { userId: finn.id, amount: 80 },
            { userId: maya.id, amount: 40 },
          ],
        },
      );
      await addUserExpense(
        me.id,
        'Payment',
        'general',
        2.01,
        SplitType.SETTLEMENT,
        'EUR',
        [
          { userId: me.id, amount: 2.01 },
          { userId: maya.id, amount: -2.01 },
        ],
        me.id,
        new Date(),
      );
      const stored = await db.balance.update({
        where: { userId_currency_friendId: { userId: me.id, friendId: maya.id, currency: 'EUR' } },
        data: { amount: { increment: 123 }, importedFromSplitwise: true },
      });
      const caller = callerFor(me);
      const result = await caller.user.getBalanceExplanation({ friendId: maya.id });
      const lines = result.totals[0]!.pairs[0]!.lines;
      assert.deepEqual(
        lines.map((line) => [line.kind, line.amount, line.entries.length]),
        [
          ['imported', 123n, 0],
          ['covered_you', -500n, 1],
          ['you_repaid', 201n, 1],
        ],
      );
      assert.equal(
        lines.reduce((n, line) => n + line.amount, 0n),
        BigInt(stored.amount),
      );
      const group = await caller.user.getBalanceExplanation({
        groupId: trip.id,
        friendId: maya.id,
      });
      assert.equal(group.totals[0]?.amount, -500n);
      assert.deepEqual(
        group.totals[0]?.pairs[0]?.lines.map((line) => line.kind),
        ['covered_you'],
      );
    } finally {
      await cleanUp([trip.id], ids);
    }
  },
);

void test(
  'only applies the group’s part of a personal settlement and isolates historical adjustments',
  { skip: !databaseUrl },
  async () => {
    const {
      createUser,
      createGroup,
      createGroupExpense,
      addUserExpense,
      SplitType,
      callerFor,
      db,
      cleanUp,
    } = await setup();
    const [me, friend, outsider] = await Promise.all([
      createUser('Me'),
      createUser('Maya'),
      createUser('Other'),
    ]);
    const trip = await createGroup('Lisbon', me.id, [me.id, friend.id]);
    const rows = (amount: number) => [
      { userId: me.id, amount },
      { userId: friend.id, amount: -amount },
    ];
    const add = (amount: number) =>
      createGroupExpense(
        trip.id,
        me.id,
        'Train',
        'travel',
        amount,
        SplitType.EXACT,
        'EUR',
        rows(amount),
        me.id,
        new Date(),
      );
    try {
      await add(8);
      await addUserExpense(
        me.id,
        'Coffee',
        'food',
        2,
        SplitType.EXACT,
        'EUR',
        rows(2),
        me.id,
        new Date(),
      );
      await addUserExpense(
        friend.id,
        'Payment',
        'general',
        10,
        SplitType.SETTLEMENT,
        'EUR',
        rows(-10),
        me.id,
        new Date(),
      );
      await add(3);
      await db.balance.create({
        data: { userId: me.id, friendId: friend.id, currency: 'USD', amount: -99 },
      });
      await db.user.update({ where: { id: friend.id }, data: { deletedAt: new Date() } });
      const caller = callerFor(me);
      const group = await caller.user.getBalanceExplanation({ groupId: trip.id });
      assert.equal(group.totals[0]?.amount, 300n);
      const pair = group.totals[0].pairs[0]!;
      assert.equal(pair.name, null);
      assert.deepEqual(
        pair.lines.map((line) => [line.kind, line.amount]),
        [
          ['you_covered', 1100n],
          ['allocation', -800n],
        ],
      );
      const result = await caller.user.getBalanceExplanation({ friendId: friend.id });
      assert.deepEqual(result.totals.find((t) => t.currency === 'USD')?.pairs[0]?.lines, [
        { kind: 'adjustment', amount: -99n, entries: [] },
      ]);
      assert.equal(result.totals.find((t) => t.currency === 'EUR')?.amount, 300n);
      await assert.rejects(callerFor(outsider).user.getBalanceExplanation({ groupId: trip.id }), {
        code: 'FORBIDDEN',
      });
    } finally {
      await cleanUp([trip.id], [me.id, friend.id, outsider.id]);
    }
  },
);

void test(
  'rejects group settlements that are not a payment between two members',
  {
    skip: !databaseUrl,
  },
  async () => {
    const {
      SplitType,
      createGroupExpense,
      editExpense,
      createUser,
      createGroup,
      callerFor,
      getBalance,
      getGroupBalance,
      cleanUp,
    } = await setup();
    const [alice, bob, carol, dave] = await Promise.all([
      createUser('Alice'),
      createUser('Bob'),
      createUser('Carol'),
      createUser('Dave'),
    ]);
    const userIds = [alice.id, bob.id, carol.id, dave.id];
    const trip = await createGroup('Trip', alice.id, [alice.id, bob.id, carol.id]);

    await createGroupExpense(
      trip.id,
      alice.id,
      'Dinner',
      'food',
      20,
      SplitType.EQUAL,
      'USD',
      [
        { userId: alice.id, amount: 10 },
        { userId: bob.id, amount: -10 },
      ],
      alice.id,
      new Date('2026-01-01'),
    );

    const settle = (
      participants: { userId: number; amount: number }[],
      amount = 10,
      paidBy = bob.id,
      expenseId?: string,
    ) =>
      callerFor(bob).group.addOrEditExpense({
        groupId: trip.id,
        expenseId,
        name: 'Settle up',
        category: 'general',
        amount,
        splitType: SplitType.SETTLEMENT,
        currency: 'USD',
        paidBy,
        participants,
      });

    await assert.rejects(
      () =>
        settle([
          { userId: bob.id, amount: 10 },
          { userId: alice.id, amount: -5 },
          { userId: carol.id, amount: -5 },
        ]),
      /between the payer and one other member/,
    );
    await assert.rejects(
      () =>
        settle([
          { userId: bob.id, amount: -10 },
          { userId: alice.id, amount: 10 },
        ]),
      /full amount/,
    );
    await assert.rejects(
      () =>
        settle(
          [
            { userId: bob.id, amount: -10 },
            { userId: alice.id, amount: 10 },
          ],
          -10,
        ),
      /more than zero/,
    );
    await assert.rejects(() => settle([{ userId: alice.id, amount: -10 }]), /one other member/);
    await assert.rejects(
      () =>
        settle([
          { userId: bob.id, amount: 10 },
          { userId: dave.id, amount: -10 },
        ]),
      /Only group members/,
    );
    // Someone outside the group cannot record a payment in it.
    await assert.rejects(
      () =>
        callerFor(dave).group.addOrEditExpense({
          groupId: trip.id,
          name: 'Settle up',
          category: 'general',
          amount: 10,
          splitType: SplitType.SETTLEMENT,
          currency: 'USD',
          paidBy: bob.id,
          participants: [
            { userId: bob.id, amount: 10 },
            { userId: alice.id, amount: -10 },
          ],
        }),
      /Not a group member/,
    );

    // Edits are checked too.
    const settlement = await settle(
      [
        { userId: bob.id, amount: 4 },
        { userId: alice.id, amount: -4 },
      ],
      4,
    );
    await assert.rejects(
      () =>
        editExpense(
          settlement.id,
          bob.id,
          'Settle up',
          'general',
          6,
          SplitType.SETTLEMENT,
          'USD',
          [
            { userId: bob.id, amount: 6 },
            { userId: alice.id, amount: -3 },
            { userId: carol.id, amount: -3 },
          ],
          bob.id,
          new Date('2026-01-02'),
        ),
      /between the payer and one other member/,
    );

    assert.equal(await getGroupBalance(trip.id, alice.id, bob.id), 600);
    assert.equal(await getBalance(alice.id, bob.id), 600);
    assert.equal(await getGroupBalance(trip.id, alice.id, carol.id), 0);

    await cleanUp([trip.id], userIds);
  },
);

void test(
  'breaks a friend balance down by group for the caller only',
  {
    skip: !databaseUrl,
  },
  async () => {
    const {
      SplitType,
      db,
      addUserExpense,
      createGroupExpense,
      createUser,
      createGroup,
      callerFor,
      assertMirrored,
      cleanUp,
    } = await setup();
    const [alice, bob, carol, mallory] = await Promise.all([
      createUser('Alice'),
      createUser('Bob'),
      createUser('Carol'),
      createUser('Mallory'),
    ]);
    const userIds = [alice.id, bob.id, carol.id, mallory.id];
    // Created one by one so the group ids, and the breakdown order, are predictable.
    const trip = await createGroup('Trip', alice.id, [alice.id, bob.id, carol.id]);
    const flat = await createGroup('Flat', alice.id, [alice.id, bob.id]);
    const old = await createGroup('Old', alice.id, [alice.id, bob.id]);
    const add = (
      groupId: number | null,
      paidBy: number,
      owedBy: number,
      amount: number,
      currency = 'USD',
    ) =>
      (groupId ? createGroupExpense.bind(null, groupId) : addUserExpense)(
        paidBy,
        'Owed',
        'general',
        amount,
        SplitType.EXACT,
        currency,
        [
          { userId: paidBy, amount },
          { userId: owedBy, amount: -amount },
        ],
        paidBy,
        new Date('2026-01-01'),
      );

    await add(trip.id, alice.id, bob.id, 10);
    await add(flat.id, bob.id, alice.id, 4);
    await add(null, alice.id, bob.id, 3);
    await add(old.id, alice.id, bob.id, 2);
    await add(trip.id, alice.id, bob.id, 7, 'EUR');
    // Balances between other people never show up.
    await add(trip.id, carol.id, bob.id, 50);
    await add(null, carol.id, alice.id, 1);
    // Bob leaves "Old" without settling, as some older data does.
    await db.groupUser.delete({ where: { groupId_userId: { groupId: old.id, userId: bob.id } } });
    await assertMirrored(userIds);

    const aliceView = await callerFor(alice).user.getBalanceBreakdownWithFriend({
      friendId: bob.id,
    });
    assert.deepEqual(aliceView, [
      {
        currency: 'USD',
        total: 1100,
        nonGroup: 300,
        groups: [
          { groupId: trip.id, name: 'Trip', amount: 1000, canSettle: true, archived: false },
          { groupId: flat.id, name: 'Flat', amount: -400, canSettle: true, archived: false },
          { groupId: old.id, name: 'Old', amount: 200, canSettle: false, archived: false },
        ],
      },
      {
        currency: 'EUR',
        total: 700,
        nonGroup: 0,
        groups: [{ groupId: trip.id, name: 'Trip', amount: 700, canSettle: true, archived: false }],
      },
    ]);

    const bobView = await callerFor(bob).user.getBalanceBreakdownWithFriend({
      friendId: alice.id,
    });
    const bobUsd = bobView.find((b) => 'USD' === b.currency);
    assert.equal(bobUsd?.total, -1100);
    assert.equal(bobUsd?.nonGroup, -300);
    assert.deepEqual(
      bobUsd?.groups.map((g) => [g.name, g.amount, g.canSettle]),
      [
        ['Trip', -1000, true],
        ['Flat', 400, true],
        [null, -200, false],
      ],
    );

    // Someone with no balances with either of them sees nothing.
    assert.deepEqual(
      await callerFor(mallory).user.getBalanceBreakdownWithFriend({ friendId: bob.id }),
      [],
    );
    assert.deepEqual(
      await callerFor(mallory).user.getBalanceBreakdownWithFriend({ friendId: alice.id }),
      [],
    );

    // Every bucket adds up to the total.
    aliceView.forEach((b) => {
      assert.equal(b.nonGroup + b.groups.reduce((sum, g) => sum + g.amount, 0), b.total);
    });

    await cleanUp([trip.id, flat.id, old.id], userIds);
  },
);

void test(
  'the friend drawer never clears offsetting groups by accident, and offers zero-total currencies',
  { skip: !databaseUrl },
  async () => {
    const {
      SplitType,
      addUserExpense,
      createGroupExpense,
      deleteExpense,
      createUser,
      createGroup,
      callerFor,
      getBalance,
      getGroupBalance,
      assertMirrored,
      cleanUp,
    } = await setup();
    const {
      buildSettleUpPayment,
      getDefaultSelection,
      getSettleUpDestinations,
      getSettleableCurrencies,
      resolveSelection,
    } = await import('~/utils/settleUp');
    const [alice, bob] = await Promise.all([createUser('Alice'), createUser('Bob')]);
    const userIds = [alice.id, bob.id];
    const trip = await createGroup('Trip', alice.id, userIds);
    const flat = await createGroup('Flat', alice.id, userIds);
    const aliceCaller = callerFor(alice);
    const bobCaller = callerFor(bob);
    const add = (groupId: number | null, paidBy: number, owedBy: number, amount: number) =>
      (groupId ? createGroupExpense.bind(null, groupId) : addUserExpense)(
        paidBy,
        'Owed',
        'general',
        amount,
        SplitType.EXACT,
        'USD',
        [
          { userId: paidBy, amount },
          { userId: owedBy, amount: -amount },
        ],
        paidBy,
        new Date('2026-01-01'),
      );
    const aliceDestinations = async () => {
      const [usd] = getSettleableCurrencies(
        await aliceCaller.user.getBalanceBreakdownWithFriend({ friendId: bob.id }),
      );
      return usd ? getSettleUpDestinations(usd) : [];
    };
    /** Submits what the drawer submits for a destination, as Alice. */
    const pay = async (id: 'all' | number, value: number) => {
      const resolved = resolveSelection(await aliceDestinations(), {
        id,
        amount: (await aliceDestinations()).find((d) => d.id === id)?.amount ?? 0,
      });
      assert.equal(resolved.status, 'ok');
      if ('ok' !== resolved.status) {
        throw new Error('unreachable');
      }
      const settlement = buildSettleUpPayment({
        destination: resolved.destination,
        currency: 'USD',
        value,
        currentUserId: alice.id,
        friendId: bob.id,
      });
      return 'group' === settlement.kind
        ? aliceCaller.group.addOrEditExpense(settlement.payment)
        : aliceCaller.user.addOrEditExpense(settlement.payment);
    };
    const state = async () => ({
      total: await getBalance(alice.id, bob.id),
      trip: await getGroupBalance(trip.id, alice.id, bob.id),
      flat: await getGroupBalance(flat.id, alice.id, bob.id),
    });

    // Bob owes Alice 10 in the trip, Alice owes Bob 10 in the flat, Bob owes Alice 5 outside.
    await add(trip.id, alice.id, bob.id, 10);
    await add(flat.id, bob.id, alice.id, 10);
    await add(null, alice.id, bob.id, 5);
    const initial = { total: 500, trip: 1000, flat: -1000 };
    assert.deepEqual(await state(), initial);

    // There is no separate non-group payment: only all balances and each group.
    assert.deepEqual(
      (await aliceDestinations()).map((d) => [d.id, d.amount]),
      [
        ['all', 500],
        [trip.id, 1000],
        [flat.id, -1000],
      ],
    );

    // Paying one group leaves the other group alone, even when it brings the total to zero.
    const tripPayment = await pay(trip.id, 5);
    assert.deepEqual(await state(), { total: 0, trip: 500, flat: -1000 });
    await assertMirrored(userIds);

    // USD is settled overall, so friend balances hide it, but its groups can still be settled.
    assert.deepEqual(await aliceCaller.user.getBalancesWithFriend({ friendId: bob.id }), []);
    const zeroTotal = await aliceDestinations();
    assert.deepEqual(
      zeroTotal.map((d) => [d.id, d.amount]),
      [
        [trip.id, 500],
        [flat.id, -1000],
      ],
    );
    assert.equal(getDefaultSelection(zeroTotal), undefined);
    await pay(flat.id, 4);
    assert.deepEqual(await state(), { total: 400, trip: 500, flat: -600 });

    // A selection made before Bob settles the trip from elsewhere is dropped, not redirected.
    const tripSelection = { id: trip.id, amount: 500 };
    const bobTrip = await bobCaller.group.addOrEditExpense({
      groupId: trip.id,
      name: 'Settle up',
      currency: 'USD',
      amount: 5,
      splitType: SplitType.SETTLEMENT,
      participants: [
        { userId: bob.id, amount: 5 },
        { userId: alice.id, amount: -5 },
      ],
      paidBy: bob.id,
      category: 'general',
    });
    assert.deepEqual(resolveSelection(await aliceDestinations(), tripSelection), {
      status: 'stale',
    });

    // Or when the trip now goes the other way.
    await add(trip.id, bob.id, alice.id, 3);
    assert.deepEqual(resolveSelection(await aliceDestinations(), tripSelection), {
      status: 'stale',
    });

    // Deleting the group payments puts both groups back.
    await deleteExpense(bobTrip.id, bob.id);
    await deleteExpense(tripPayment.id, alice.id);
    assert.deepEqual(await state(), { total: 600, trip: 700, flat: -600 });
    await assertMirrored(userIds);

    await cleanUp([trip.id, flat.id], userIds);
  },
);
