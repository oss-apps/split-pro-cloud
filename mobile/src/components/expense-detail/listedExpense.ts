import { type RouterOutputs } from '@/lib/api';

import { type DetailUser } from './expenseDetail';

type Details = RouterOutputs['user']['getExpenseDetails'];
type ActivityExpense = RouterOutputs['user']['getAllExpenses'][number]['expense'];
type GroupExpense = RouterOutputs['group']['getExpenses'][number];
type Group = Pick<
  NonNullable<RouterOutputs['group']['getGroupDetails']>,
  'id' | 'name' | 'groupUsers'
>;

type ListedParticipant = {
  userId: number;
  amount: number;
  paid: number | null;
  user: DetailUser;
};

/** What the lists already know about an expense, to show while its details load. */
export type ListedExpense = Pick<
  Details,
  | 'name'
  | 'amount'
  | 'currency'
  | 'paidBy'
  | 'splitType'
  | 'expenseDate'
  | 'createdAt'
  | 'groupId'
  | 'deletedAt'
  | 'deletedBy'
> & {
  group: { name: string } | null;
  paidByUser: DetailUser;
  deletedByUser: DetailUser | null;
  /** Everyone in it, or null when the list only has some of them. */
  expenseParticipants: ListedParticipant[] | null;
};

/** The lists in memory. Any of them can be older than the others. */
export type ExpenseLists = {
  activity: ActivityExpense | undefined;
  group: GroupExpense | undefined;
  /** Friends' pages don't have enough to show, but can know of a newer version. */
  friends: { updatedAt: Date }[];
  groupDetails: Group | undefined;
};

export const getListedExpense = ({
  activity,
  group,
  friends,
  groupDetails,
}: ExpenseLists): ListedExpense | undefined => {
  const versions = [activity, group, ...friends].map((copy) => copy?.updatedAt.getTime() ?? 0);
  const isNewest = (copy: { updatedAt: Date }) =>
    Math.max(...versions) === copy.updatedAt.getTime();

  if (group && groupDetails && isNewest(group)) {
    const members = new Map(groupDetails.groupUsers.map(({ user }) => [user.id, user]));
    return {
      ...group,
      group: groupDetails,
      expenseParticipants: group.expenseParticipants.map((participant) => ({
        ...participant,
        user: members.get(participant.userId) ?? participant.user,
      })),
    };
  }

  if (activity && isNewest(activity)) {
    return {
      ...activity,
      // Only your own row, unless several people paid: then `payers` is everyone in it.
      expenseParticipants:
        activity.payers?.map((payer) => ({
          ...payer,
          user: { ...payer.user, id: payer.userId },
        })) ?? null,
    };
  }

  return undefined;
};

/**
 * People in the order they were already shown, new ones last. The server sends them in no fixed
 * order, so without this rows could swap places when the details arrive.
 */
export const inShownOrder = <T extends { userId: number }>(
  people: T[],
  shown: { userId: number }[] | null | undefined,
) => {
  const places = new Map(shown?.map(({ userId }, index) => [userId, index]));
  const placeOf = ({ userId }: T) => places.get(userId) ?? places.size;
  return [...people].sort((a, b) => placeOf(a) - placeOf(b));
};
