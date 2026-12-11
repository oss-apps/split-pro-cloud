/**
 * Who owes whom on one expense: the only rule for turning an expense into money between two
 * people. Balances (Balance and GroupBalance), the reconciler, friend pages, the friend export,
 * activity, notifications and the API all read it from here.
 *
 * Every participant row has `amount`: what they are owed (positive) or owe (negative) on the
 * expense. Rows add up to zero.
 *
 * - One payer (`paid` null on every row): everyone else settles their amount with the payer
 *   (`paidBy`), as SplitPro always has.
 * - Several payers: debts go straight from those who owe (amount < 0) to those who are owed
 *   (amount > 0); nobody else owes or is owed anything. Each debt is shared among the people owed
 *   in proportion to what they are owed, in whole cents with exact totals (`allocateDebts`).
 *
 * When one person is owed everything (or owes everything), both rules give exactly the same
 * flows: proofs/multiPayerFlows proves the multi-payer rule reduces to the one-payer rule there.
 * Refunds (negative expenses) follow the same signs.
 */

/** `from` owes `to` `amount` cents because of this expense. */
export type Flow = { from: number; to: number; amount: number };

export type FlowExpense = {
  paidBy: number;
  /** For one payer the rows of the people asked about are enough; with several, all rows. */
  expenseParticipants: { userId: number; amount: number; paid?: number | null }[];
};

/**
 * Shares debts among credits: entry [i][j] is what debtor i pays creditor j. Inputs are positive
 * cents, sorted by user id, with equal totals T (it throws otherwise). The result is exact for every debtor (row sums)
 * and every creditor (column sums), and each entry is d[i]·c[j]/T rounded down or up.
 *
 * Starting from the exact shares, it removes the fractions a cycle at a time: around a cycle of
 * cells with fractions, adding and taking the same amount in turn keeps every row and column
 * total, and taking the largest such step makes at least one cell whole. This is exactly the
 * algorithm proved in proofs/multiPayerFlows (reference.mjs there is the step-by-step port the
 * tests compare with).
 */
export const allocateDebts = (debts: bigint[], credits: bigint[]): bigint[][] => {
  const m = debts.length;
  const n = credits.length;
  const total = debts.reduce((sum, debt) => sum + debt, 0n);
  if (total !== credits.reduce((sum, credit) => sum + credit, 0n)) {
    throw new Error('Debts and credits must add up to the same total');
  }
  if (0n === total) {
    return debts.map(() => credits.map(() => 0n));
  }

  // What is left of each exact share after its whole cents, in 1/total of a cent: 0..total.
  const rest = debts.map((debt) => credits.map((credit) => (debt * credit) % total));
  // Vertices: debtors 0..m-1, creditors m..m+n-1. A cell is open while it holds a fraction.
  const isOpen = (u: number, v: number) => {
    const [row, column] = u < v ? [u, v - m] : [v, u - m];
    if (row >= m || column < 0) {
      return false;
    }
    const value = rest[row]![column]!;
    return 0n < value && value < total;
  };
  const next = (previous: number, current: number) => {
    for (let vertex = 0; vertex < m + n; vertex++) {
      if (vertex !== previous && isOpen(current, vertex)) {
        return vertex;
      }
    }
    return current;
  };
  const cellOf = (a: number, b: number) => (a < b ? [a, b - m] : [b, a - m]) as [number, number];

  // Each round closes at least one cell, so m·n rounds always finish.
  Array.from({ length: m * n }).some(() => {
    const start = rest.findIndex((row, i) => row.some((_, j) => isOpen(i, m + j)));
    if (-1 === start) {
      return true;
    }

    const walk = [start, next(-1, start)];
    const seenAt = new Map(walk.map((vertex, index) => [vertex, index]));
    let repeatAt: number | undefined;
    while (undefined === repeatAt) {
      const vertex = next(walk.at(-2)!, walk.at(-1)!);
      repeatAt = seenAt.get(vertex);
      seenAt.set(vertex, seenAt.get(vertex) ?? walk.length);
      walk.push(vertex);
    }

    const cycle = walk.slice(repeatAt, -1).map((vertex, offset) => ({
      cell: cellOf(vertex, walk[repeatAt! + offset + 1]!),
      add: 0 === (repeatAt! + offset) % 2,
    }));
    const step = cycle
      .map(({ cell: [i, j], add }) => (add ? total - rest[i]![j]! : rest[i]![j]!))
      .reduce((smallest, room) => (room < smallest ? room : smallest));
    cycle.forEach(({ cell: [i, j], add }) => {
      const row = rest[i]!;
      row[j] = row[j]! + (add ? step : -step);
    });
    return false;
  });

  return debts.map((debt, i) =>
    credits.map((credit, j) => (debt * credit) / total + (rest[i]![j] === total ? 1n : 0n)),
  );
};

/**
 * The flows of an expense. One payer: one flow per other participant, with the payer, even when
 * it is 0 (that is what has always made them friends). Several payers: only flows above 0, from
 * the people who owe to the people owed, by user id.
 */
export const expenseFlows = (expense: FlowExpense): Flow[] => {
  const rows = expense.expenseParticipants;
  if (!rows.some((row) => null !== (row.paid ?? null))) {
    return rows
      .filter((row) => row.userId !== expense.paidBy)
      .map((row) =>
        0 < row.amount
          ? { from: expense.paidBy, to: row.userId, amount: row.amount }
          : { from: row.userId, to: expense.paidBy, amount: -row.amount },
      );
  }

  const byId = [...rows].sort((a, b) => a.userId - b.userId);
  const debtors = byId.filter((row) => 0 > row.amount);
  const creditors = byId.filter((row) => 0 < row.amount);
  const shares = allocateDebts(
    debtors.map((row) => BigInt(-row.amount)),
    creditors.map((row) => BigInt(row.amount)),
  );

  return debtors.flatMap((debtor, i) =>
    creditors
      .map((creditor, j) => ({
        from: debtor.userId,
        to: creditor.userId,
        amount: Number(shares[i]![j]!),
      }))
      .filter((flow) => 0 < flow.amount),
  );
};

/**
 * What the expense moves between two people: positive when `friendId` owes `userId`. This is
 * exactly how it changes Balance(userId -> friendId).
 */
export const getPairAmount = (expense: FlowExpense, userId: number, friendId: number) =>
  expenseFlows(expense).reduce(
    (sum, flow) =>
      flow.from === friendId && flow.to === userId
        ? sum + flow.amount
        : flow.from === userId && flow.to === friendId
          ? sum - flow.amount
          : sum,
    0,
  );

/** One side of a balance change: positive means `friendId` owes `userId` more. */
export type BalanceRow = { userId: number; friendId: number; amount: number };

/**
 * The balance rows an expense writes (direction 1) or reverts (direction -1): each flow on both
 * sides, in a stable order so concurrent transactions don't deadlock.
 */
export const getBalanceRows = (expense: FlowExpense, direction: 1 | -1): BalanceRow[] =>
  expenseFlows(expense)
    .flatMap((flow) => [
      { userId: flow.to, friendId: flow.from, amount: flow.amount * direction },
      { userId: flow.from, friendId: flow.to, amount: -flow.amount * direction },
    ])
    .sort((a, b) => a.userId - b.userId || a.friendId - b.friendId);
