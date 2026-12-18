import React from 'react';

import { AddExpense } from '@/app/(app)/add';
import { FriendBalance } from '@/app/(app)/balances/[friendId]';
import { ExpenseDetail } from '@/app/(app)/expenses/[expenseId]';
import { GroupDetail } from '@/app/(app)/groups/[groupId]';
import { type PaneEntry } from '@/store/paneStore';

/** What a right pane shows: the same screens the phone layout pushes. */
export const PaneDetail: React.FC<{ entry: PaneEntry }> = ({ entry }) => {
  switch (entry.kind) {
    case 'friend':
      return <FriendBalance friendId={entry.friendId} />;
    case 'group':
      return <GroupDetail groupId={entry.groupId} />;
    case 'expense':
      return <ExpenseDetail expenseId={entry.expenseId} />;
    case 'add':
      return <AddExpense params={entry.params} />;
  }
};
