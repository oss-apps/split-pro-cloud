import { format } from 'date-fns';

import { getNetWithFriend } from './expenseLabels';
import { type PayerRow } from './payerText';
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
  expenseParticipants: { userId: number; amount: number; paid?: number | null }[];
  /** Every row, when several people paid. */
  payers?: PayerRow[] | null;
};

/**
 * Text people typed, safe to open in a spreadsheet: one starting with these characters would run as
 * a formula, so it gets a leading ' (https://owasp.org/www-community/attacks/CSV_Injection).
 */
const toTextCell = (text: string) => (/^[=+\-@\t\r\n＝＋－＠]/.test(text) ? `'${text}` : text);

/** A cell as written to the file, quoted when it holds a separator, a quote or a line break. */
export const escapeCsvCell = (cell: string | number) =>
  'string' === typeof cell && /[",;\t\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;

/**
 * One row of the CSV of expenses with a friend, for the web and the app. "You Lent" and "You Owe"
 * are what the expense moves between the two (`getNetWithFriend`), never who paid. "Paid By" names
 * whoever paid the most.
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
    toTextCell(
      expense.paidBy === currentUserId
        ? 'You'
        : expense.paidBy === friendId
          ? friendName
          : expense.payers?.find((payer) => payer.userId === expense.paidBy)?.user.name ?? '',
    ),
    toTextCell(expense.name),
    toTextCell(expense.category),
    toUIString(expense.amount ?? 0),
    expense.splitType,
    format(new Date(expense.expenseDate), 'yyyy-MM-dd HH:mm:ss'),
    toTextCell(expense.currency),
    !isSettlement && 0 < net ? toUIString(net) : 0,
    !isSettlement && 0 > net ? toUIString(net) : 0,
    isSettlement ? toUIString(net) : 0,
  ];
};
