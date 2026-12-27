import { type RouterOutputs } from '@/lib/api';

type Balance = RouterOutputs['user']['getBalances']['balances'][number];

/**
 * One row per open currency. `getBalances` returns each friend's largest balance, plus every open
 * one in `currencies` when there are several. A server without it leaves that row with its `*`.
 */
export const expandCurrencies = (balances: Balance[]): Balance[] =>
  balances.flatMap(
    (row) => row.currencies?.map((open) => ({ ...row, ...open, hasMore: false })) ?? [row],
  );

export const filterBalances = (balances: Balance[], search: string) => {
  const query = search.trim().toLocaleLowerCase();
  return balances.filter((row) =>
    `${row.friend.name ?? ''} ${row.friend.email ?? ''}`.toLocaleLowerCase().includes(query),
  );
};
