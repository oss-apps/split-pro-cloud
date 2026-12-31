import type { TFunction } from 'i18next';

// Reuse translated labels when the approved English matches. Rows and notices stay text-only.
const states = {
  'balances-new': {
    art: 'place-setting',
    title: 'balances.empty_title',
    line: 'empty.balances_new_line',
    button: 'balances.add_expense',
  },
  'balances-clear': { art: 'handshake', title: 'empty.settled', line: 'empty.balances_clear_line' },
  'balances-search': {
    art: 'lens',
    title: 'balances.no_results',
    line: 'empty.balances_search_line',
    button: 'empty.clear_filters',
  },
  'friend-new': {
    art: 'coffee',
    title: 'balances.friend.no_expenses',
    line: 'balances.friend.no_expenses_description',
    button: 'groups.add_expense',
  },
  'friend-clear': { art: 'cheers', title: 'empty.settled', line: 'empty.friend_clear_line' },
  'friend-missing': {
    art: 'portrait',
    title: 'balances.friend.not_found',
    line: 'empty.friend_missing_line',
    button: 'empty.back_to_balances',
  },
  'groups-new': {
    art: 'open-table',
    title: 'screens.groups_empty',
    line: 'empty.groups_new_line',
    button: 'groups.create_group',
  },
  'groups-archived': {
    art: 'open-table',
    title: 'empty.groups_archived_title',
    line: 'empty.groups_archived_line',
    button: 'groups.create_group',
  },
  'group-alone': {
    art: 'chair',
    title: 'empty.group_alone_title',
    line: 'empty.group_alone_line',
    button: 'groups.share_invite_link',
  },
  'group-new': {
    art: 'picnic',
    title: 'groups.no_expenses',
    line: 'groups.no_expenses_description',
    button: 'groups.add_expense',
  },
  'group-clear': { art: 'garland', title: 'empty.settled', line: 'empty.group_clear_line' },
  'group-archived': {
    art: null,
    title: 'balances.settle.archived_group_hint',
    line: 'empty.group_archived_line',
    button: 'groups.unarchive',
  },
  'group-archived-empty': {
    art: 'archive',
    title: 'empty.group_archived_empty_title',
    line: 'empty.group_archived_empty_line',
    button: 'groups.unarchive',
  },
  'group-recurring': {
    art: 'calendar',
    title: 'empty.group_recurring_title',
    line: 'empty.group_recurring_line',
    button: 'groups.add_expense',
  },
  'group-missing': {
    art: 'signpost',
    title: 'groups.not_found',
    line: 'empty.group_missing_line',
    button: 'empty.back_to_groups',
  },
  'members-new': { art: 'mail', title: 'empty.members_new_title', line: 'empty.members_new_line' },
  'members-search': {
    art: 'lens',
    title: 'balances.no_results',
    line: 'empty.members_search_line',
    button: 'empty.clear_search',
  },
  'invite-invalid': {
    art: 'torn-invite',
    title: 'empty.invite_invalid_title',
    line: 'empty.invite_invalid_line',
  },
  'activity-new': {
    art: 'postbox',
    title: 'screens.activity_empty',
    line: 'empty.activity_new_line',
    button: 'groups.add_expense',
  },
  'activity-search': {
    art: 'lens',
    title: 'activity.no_results',
    line: 'activity.no_results_description',
    button: 'empty.clear_search',
  },
  'spending-new': {
    art: 'pie',
    title: 'activity.no_spending',
    line: 'empty.spending_new_line',
    button: 'groups.add_expense',
  },
  'spending-month': {
    art: 'pie',
    title: 'empty.spending_month_title',
    line: 'empty.spending_month_line',
    button: 'empty.choose_month',
  },
  'participant-new': {
    art: 'address-book',
    title: 'empty.participant_new_title',
    line: 'empty.participant_new_line',
  },
  'participant-search': {
    art: 'lens',
    title: 'expense.no_matches',
    line: 'empty.members_new_line',
    button: 'empty.clear_search',
  },
  'currency-search': {
    art: 'coins',
    title: 'currency.none',
    line: 'empty.currency_search_line',
    button: 'empty.clear_search',
  },
  'receipt-new': {
    art: null,
    title: 'empty.receipt_new_title',
    line: 'empty.receipt_new_line',
    button: 'expense.add_receipt',
  },
  'receipt-hidden': {
    art: null,
    title: 'expense.detail.receipt_attached',
    line: 'empty.receipt_hidden_line',
  },
  'receipt-denied': {
    art: null,
    title: 'empty.receipt_denied_title',
    line: 'empty.receipt_denied_line',
    button: 'notifications.open_settings',
  },
  'receipt-failed': {
    art: null,
    title: 'empty.receipt_failed_title',
    line: 'empty.receipt_failed_line',
    button: 'empty.choose_photo',
  },
  'expense-deleted': {
    art: null,
    title: 'expense.detail.deleted',
    line: 'empty.expense_deleted_line',
  },
  'expense-observer': {
    art: null,
    title: 'empty.expense_observer_title',
    line: 'empty.expense_observer_line',
  },
  'expense-even': { art: null, title: 'empty.expense_even_title', line: 'empty.expense_even_line' },
  'expense-missing': {
    art: 'scraps',
    title: 'empty.expense_missing_title',
    line: 'empty.expense_missing_line',
    button: 'empty.back_to_activity',
  },
  'shortcut-gone': {
    art: null,
    title: 'empty.shortcut_gone_title',
    line: 'empty.shortcut_gone_line',
    button: 'groups.add_expense',
  },
  'settle-friend': {
    art: 'cheers',
    title: 'empty.nothing_to_settle',
    line: 'empty.settle_friend_line',
    button: 'expense.done',
  },
  'settle-group': {
    art: 'garland',
    title: 'empty.nothing_to_settle',
    line: 'empty.settle_group_line',
    button: 'expense.done',
  },
  'settle-offset': {
    art: null,
    title: 'empty.settle_offset_title',
    line: 'empty.settle_offset_line',
  },
  'settle-disabled': {
    art: null,
    title: 'empty.settle_disabled_title',
    line: 'empty.settle_disabled_line',
  },
  'settle-target': {
    art: 'signpost',
    title: 'empty.settle_target_title',
    line: 'empty.settle_target_line',
    button: 'empty.view_balances',
  },
  'settle-changed': {
    art: null,
    title: 'empty.settle_changed_title',
    line: 'empty.settle_changed_line',
    button: 'empty.choose_again',
  },
  'signin-error': {
    art: null,
    title: 'empty.signin_error_title',
    line: 'empty.connection',
    button: 'common.retry',
  },
  'code-wait': { art: null, title: 'empty.code_wait_title', line: 'empty.code_wait_line' },
  'notifications-off': {
    art: 'bell',
    title: 'notifications.denied_title',
    line: 'empty.notifications_off_line',
    button: 'notifications.prompt_enable',
  },
  'notifications-denied': {
    art: null,
    title: 'notifications.denied_title',
    line: 'notifications.denied_message',
    button: 'notifications.open_settings',
  },
  'notifications-unsupported': {
    art: null,
    title: 'empty.notifications_unsupported_title',
    line: 'empty.notifications_unsupported_line',
  },
  'updates-new': { art: 'paper', title: 'empty.updates_new_title', line: 'empty.updates_new_line' },
  offline: {
    art: 'kite',
    title: 'empty.offline_title',
    line: 'empty.offline_line',
    button: 'common.retry',
  },
  'not-found': {
    art: 'island',
    title: 'empty.not_found_title',
    line: 'empty.not_found_line',
    button: 'empty.go_to_splitpro',
  },
  'balances-error': {
    art: 'rain',
    title: 'empty.balances_error_title',
    line: 'empty.connection',
    button: 'common.retry',
  },
  'friend-error': {
    art: 'rain',
    title: 'empty.friend_error_title',
    line: 'empty.connection',
    button: 'common.retry',
  },
  'groups-error': {
    art: 'rain',
    title: 'empty.groups_error_title',
    line: 'empty.connection',
    button: 'common.retry',
  },
  'group-error': {
    art: 'rain',
    title: 'empty.group_error_title',
    line: 'empty.connection',
    button: 'common.retry',
  },
  'group-expenses-error': {
    art: 'rain',
    title: 'empty.group_expenses_error_title',
    line: 'empty.group_expenses_error_line',
    button: 'common.retry',
  },
  'activity-error': {
    art: 'rain',
    title: 'empty.activity_error_title',
    line: 'empty.connection',
    button: 'common.retry',
  },
  'spending-error': {
    art: 'rain',
    title: 'empty.spending_error_title',
    line: 'empty.spending_error_line',
    button: 'common.retry',
  },
  'expense-error': {
    art: 'rain',
    title: 'empty.expense_error_title',
    line: 'empty.connection',
    button: 'common.retry',
  },
  'form-error': {
    art: 'pencil',
    title: 'empty.form_error_title',
    line: 'empty.form_error_line',
    button: 'groups.add_expense',
  },
  'people-error': {
    art: 'rain',
    title: 'common.something_went_wrong',
    line: 'empty.connection',
    button: 'common.retry',
  },
  'settle-error': {
    art: 'rain',
    title: 'empty.balances_error_title',
    line: 'empty.settle_error_line',
    button: 'common.retry',
  },
  'updates-error': {
    art: 'paper',
    title: 'empty.updates_error_title',
    line: 'empty.connection',
    button: 'common.retry',
  },
} as const;

export type EmptyStateId = keyof typeof states;

export function emptyCopy(
  t: TFunction,
  id: EmptyStateId,
  values: { name?: string; query?: string; date?: string; time?: string } = {},
) {
  const state = states[id];
  return {
    art: state.art,
    title: t(state.title),
    line: t(state.line, values),
    button: 'button' in state ? t(state.button) : undefined,
  };
}

export function emptyNotice(
  t: TFunction,
  id: EmptyStateId,
  values?: Parameters<typeof emptyCopy>[2],
) {
  const { title, line } = emptyCopy(t, id, values);
  return `${title}\n${line}`;
}
