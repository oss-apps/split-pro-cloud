import { useQueryClient } from '@tanstack/react-query';
import { getQueryKey } from '@trpc/react-query';
import { useMemo } from 'react';

import { type RouterOutputs, api } from '@/lib/api';

import { getListedExpense } from './listedExpense';

/** The expense as the lists in memory had it when it was opened. Nothing is requested or stored. */
export const useListedExpense = (expenseId: string) => {
  const queryClient = useQueryClient();
  const utils = api.useUtils();

  return useMemo(() => {
    const isIt = ({ id }: { id: string }) => expenseId === id;
    const group = queryClient
      .getQueriesData<RouterOutputs['group']['getExpenses']>(getQueryKey(api.group.getExpenses))
      .flatMap(([, expenses]) => expenses?.find(isIt) ?? [])[0];
    const friends = queryClient
      .getQueriesData<RouterOutputs['user']['getExpensesWithFriend']>(
        getQueryKey(api.user.getExpensesWithFriend),
      )
      .flatMap(([, expenses]) => expenses?.find(isIt) ?? []);

    return getListedExpense({
      activity: utils.user.getAllExpenses.getData()?.find((row) => expenseId === row.expenseId)
        ?.expense,
      group,
      friends,
      groupDetails: group?.groupId
        ? (utils.group.getGroupDetails.getData({ groupId: group.groupId }) ?? undefined)
        : undefined,
    });
  }, [expenseId, queryClient, utils]);
};
