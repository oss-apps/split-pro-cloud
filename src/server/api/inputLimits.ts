/**
 * Upper bounds for arrays the app sends to the tRPC routers. Zod checks every item of an array,
 * so an unbounded one lets a single request make the server do (and hold) a lot of work. Each
 * bound is far above real use: groups have no member cap, so anything a real group could send
 * fits. The public API has its own, tighter limits (100 people per expense, 50 members per call).
 */

/** People in one expense: who shares it, and who paid it. */
export const MAX_EXPENSE_PEOPLE = 1000;

/** People added to a group in one call. */
export const MAX_MEMBERS_PER_ADD = 1000;

/**
 * A Splitwise import (friends with a balance, groups, and their members). Splitwise publishes no
 * cap on either, so these are generous: the tRPC request body (1 MB) runs out well before them.
 */
export const MAX_SPLITWISE_FRIENDS = 10_000;
export const MAX_SPLITWISE_GROUPS = 5000;
export const MAX_SPLITWISE_GROUP_MEMBERS = 1000;
/** Balances per friend: one per currency, and Splitwise has under 200 currencies. */
export const MAX_SPLITWISE_BALANCES = 500;
