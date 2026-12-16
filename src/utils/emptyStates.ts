import type { TFunction } from 'i18next';

// Reuse translated labels when the approved English matches. Rows and notices stay text-only.
const states = {
  'balances-new': {
    art: 'place-setting',
    title: 'empty.balances_new_title',
    line: 'empty.balances_new_line',
    button: 'empty.add_expense',
  },
  'balances-clear': { art: 'handshake', title: 'empty.settled', line: 'empty.balances_clear_line' },
  'friend-new': {
    art: 'coffee',
    title: 'empty.no_expenses',
    line: 'empty.friend_new_line',
    button: 'empty.add_expense',
  },
  'friend-clear': { art: 'cheers', title: 'empty.settled', line: 'empty.friend_clear_line' },
  'friend-search': {
    art: 'lens',
    title: 'empty.no_matches',
    line: 'empty.try_description',
    button: 'expense_search.clear',
  },
  'friend-missing': {
    art: 'portrait',
    title: 'empty.friend_missing_title',
    line: 'empty.friend_missing_line',
    button: 'empty.back_to_balances',
  },
  'expenses-index': {
    art: 'ledger',
    title: 'empty.no_expenses',
    line: 'empty.expenses_index_line',
    button: 'empty.add_expense',
  },
  'groups-new': {
    art: 'open-table',
    title: 'empty.groups_new_title',
    line: 'empty.groups_new_line',
    button: 'empty.create_group',
  },
  'groups-archived': {
    art: 'open-table',
    title: 'empty.groups_archived_title',
    line: 'empty.groups_archived_line',
    button: 'empty.create_group',
  },
  'group-alone': {
    art: 'chair',
    title: 'empty.group_alone_title',
    line: 'empty.group_alone_line',
    button: 'group.add_members',
  },
  'group-new': {
    art: 'picnic',
    title: 'empty.no_expenses',
    line: 'empty.group_new_line',
    button: 'empty.add_expense',
  },
  'group-clear': { art: 'garland', title: 'empty.settled', line: 'empty.group_clear_line' },
  'group-archived': {
    art: null,
    title: 'settle.archived_group_hint',
    line: 'empty.group_archived_line',
    button: 'group.unarchive',
  },
  'group-archived-empty': {
    art: 'archive',
    title: 'empty.group_archived_empty_title',
    line: 'empty.group_archived_empty_line',
    button: 'group.unarchive',
  },
  'group-search': {
    art: 'lens',
    title: 'empty.no_matches',
    line: 'empty.try_description',
    button: 'expense_search.clear',
  },
  'group-recurring': {
    art: 'calendar',
    title: 'empty.group_recurring_title',
    line: 'empty.group_recurring_line',
    button: 'empty.add_expense',
  },
  'group-missing': {
    art: 'signpost',
    title: 'empty.group_missing_title',
    line: 'empty.group_missing_line',
    button: 'empty.back_to_groups',
  },
  'members-new': { art: 'mail', title: 'empty.members_new_title', line: 'empty.members_new_line' },
  'members-search': {
    art: 'lens',
    title: 'empty.members_search_title',
    line: 'empty.members_search_line',
    button: 'expense_search.clear',
  },
  'invite-invalid': {
    art: 'torn-invite',
    title: 'empty.invite_invalid_title',
    line: 'empty.invite_invalid_line',
  },
  'activity-new': {
    art: 'postbox',
    title: 'empty.activity_new_title',
    line: 'empty.activity_new_line',
    button: 'empty.add_expense',
  },
  'spending-new': {
    art: 'pie',
    title: 'activity.no_spending',
    line: 'empty.spending_new_line',
    button: 'empty.add_expense',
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
    title: 'empty.participant_search_title',
    line: 'empty.members_new_line',
    button: 'expense_search.clear',
  },
  'currency-search': {
    art: 'coins',
    title: 'empty.currency_search_title',
    line: 'empty.currency_search_line',
    button: 'expense_search.clear',
  },
  'receipt-new': {
    art: null,
    title: 'empty.receipt_new_title',
    line: 'empty.receipt_new_line',
    button: 'empty.add_receipt',
  },
  'receipt-failed': {
    art: null,
    title: 'empty.receipt_failed_title',
    line: 'empty.receipt_failed_line',
    button: 'empty.choose_photo',
  },
  'expense-deleted': {
    art: null,
    title: 'empty.expense_deleted_title',
    line: 'empty.expense_deleted_line',
  },
  'expense-missing': {
    art: 'scraps',
    title: 'empty.expense_missing_title',
    line: 'empty.expense_missing_line',
    button: 'empty.back_to_activity',
  },
  'settle-friend': {
    art: 'cheers',
    title: 'empty.nothing_to_settle',
    line: 'empty.settle_friend_line',
    button: 'empty.done',
  },
  'settle-group': {
    art: 'garland',
    title: 'empty.nothing_to_settle',
    line: 'empty.settle_group_line',
    button: 'empty.done',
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
    button: 'common.try_again',
  },
  'signin-check': {
    art: null,
    title: 'empty.signin_check_title',
    line: 'empty.signin_check_line',
    button: 'common.try_again',
  },
  'signin-email': {
    art: null,
    title: 'empty.signin_email_title',
    line: 'empty.signin_email_line',
    button: 'empty.sign_in_with_google',
  },
  'code-wait': { art: null, title: 'empty.code_wait_title', line: 'empty.code_wait_line' },
  'keys-new': {
    art: 'keys',
    title: 'empty.keys_new_title',
    line: 'empty.keys_new_line',
    button: 'api_access.create_key',
  },
  'apps-new': {
    art: 'plugs',
    title: 'empty.apps_new_title',
    line: 'empty.apps_new_line',
    button: 'empty.how_to_connect',
  },
  'access-unused': { art: null, title: 'api_access.never_used', line: 'empty.access_unused_line' },
  'oauth-error': { art: 'plugs', title: 'empty.oauth_error_title', line: 'empty.oauth_error_line' },
  'notifications-off': {
    art: 'bell',
    title: 'empty.notifications_off_title',
    line: 'empty.notifications_off_line',
    button: 'empty.turn_on',
  },
  'notifications-unsupported': {
    art: null,
    title: 'empty.notifications_unsupported_title',
    line: 'empty.notifications_unsupported_line',
  },
  'language-search': {
    art: 'letters',
    title: 'empty.language_search_title',
    line: 'empty.language_search_line',
    button: 'expense_search.clear',
  },
  'import-new': {
    art: null,
    title: 'empty.import_new_title',
    line: 'empty.import_new_line',
    button: 'import.choose_file',
  },
  'import-empty': {
    art: 'folder',
    title: 'empty.import_empty_title',
    line: 'empty.import_empty_line',
    button: 'empty.choose_another_file',
  },
  'import-failed': {
    art: null,
    title: 'empty.import_failed_title',
    line: 'empty.import_failed_line',
    button: 'empty.choose_another_file',
  },
  'quick-new': { art: 'pizza', title: 'empty.participant_new_title', line: 'empty.quick_new_line' },
  'quick-expenses': {
    art: 'pizza',
    title: 'empty.quick_expenses_title',
    line: 'empty.quick_expenses_line',
    button: 'empty.add_expense',
  },
  'quick-clear': {
    art: 'garland',
    title: 'empty.quick_clear_title',
    line: 'empty.quick_clear_line',
  },
  'quick-missing': {
    art: 'torn-invite',
    title: 'empty.quick_missing_title',
    line: 'empty.quick_missing_line',
    button: 'empty.start_a_new_split',
  },
  offline: {
    art: 'kite',
    title: 'empty.offline_title',
    line: 'empty.offline_line',
    button: 'common.try_again',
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
    button: 'common.try_again',
  },
  'friend-error': {
    art: 'rain',
    title: 'empty.friend_error_title',
    line: 'empty.connection',
    button: 'common.try_again',
  },
  'groups-error': {
    art: 'rain',
    title: 'empty.groups_error_title',
    line: 'empty.connection',
    button: 'common.try_again',
  },
  'group-error': {
    art: 'rain',
    title: 'empty.group_error_title',
    line: 'empty.connection',
    button: 'common.try_again',
  },
  'group-expenses-error': {
    art: 'rain',
    title: 'empty.group_expenses_error_title',
    line: 'empty.group_expenses_error_line',
    button: 'common.try_again',
  },
  'activity-error': {
    art: 'rain',
    title: 'empty.activity_error_title',
    line: 'empty.connection',
    button: 'common.try_again',
  },
  'spending-error': {
    art: 'rain',
    title: 'empty.spending_error_title',
    line: 'empty.spending_error_line',
    button: 'common.try_again',
  },
  'expense-error': {
    art: 'rain',
    title: 'empty.expense_error_title',
    line: 'empty.connection',
    button: 'common.try_again',
  },
  'form-error': {
    art: 'pencil',
    title: 'empty.form_error_title',
    line: 'empty.form_error_line',
    button: 'empty.add_expense',
  },
  'settle-error': {
    art: 'rain',
    title: 'empty.balances_error_title',
    line: 'empty.settle_error_line',
    button: 'common.try_again',
  },
  'quick-error': {
    art: 'rain',
    title: 'empty.quick_error_title',
    line: 'empty.connection',
    button: 'common.try_again',
  },
  'access-error': {
    art: 'rain',
    title: 'empty.access_error_title',
    line: 'empty.access_error_line',
    button: 'common.try_again',
  },
} as const;

export type EmptyStateId = keyof typeof states;

export function emptyCopy(t: TFunction, id: EmptyStateId, values: Record<string, string> = {}) {
  const state = states[id];
  return {
    art: state.art,
    title: t(state.title, values),
    line: t(state.line, values),
    button: 'button' in state ? t(state.button) : undefined,
  };
}

export function emptyNotice(t: TFunction, id: EmptyStateId, values?: Record<string, string>) {
  const { title, line } = emptyCopy(t, id, values);
  return `${title}\n${line}`;
}
