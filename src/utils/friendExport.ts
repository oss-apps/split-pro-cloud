import { format } from 'date-fns';

import { getNetWithFriend } from './expenseLabels';
import { toUIString } from './numbers';

/** The friend CSV's columns. They stay English, like the rest of the data export. */
export const FRIEND_CSV_HEADERS = [
  'Paid By',
  'Name',
  'Category',
  'Amount',
  'Split Type',
  'Expense Date',
  'Currency',
  'You Lent',
  'You Owe',
  'Settlement',
] as const;

type ExportExpense = {
  paidBy: number;
  name: string;
  category: string;
  amount: number;
  splitType: string;
  expenseDate: Date;
  currency: string;
  expenseParticipants: { userId: number; amount: number }[];
};

/**
 * One row of the CSV of expenses with a friend, for the web and the app. "You Lent" and "You Owe"
 * follow what the expense moves between the two (`getNetWithFriend`), never who paid: with
 * several payers, someone who didn't pay the most can still be owed.
 */
export const toFriendCsvRow = (
  expense: ExportExpense,
  currentUserId: number,
  friendId: number,
  friendName: string,
): (string | number)[] => {
  const net = getNetWithFriend(expense, currentUserId, friendId);
  const isSettlement = 'SETTLEMENT' === expense.splitType;

  return [
    expense.paidBy === currentUserId ? 'You' : friendName,
    expense.name,
    expense.category,
    toUIString(expense.amount ?? 0),
    expense.splitType,
    format(new Date(expense.expenseDate), 'yyyy-MM-dd HH:mm:ss'),
    expense.currency,
    !isSettlement && 0 < net ? toUIString(net) : 0,
    !isSettlement && 0 > net ? toUIString(net) : 0,
    isSettlement ? toUIString(net) : 0,
  ];
};
