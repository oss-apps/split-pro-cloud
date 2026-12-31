import { RecurringFrequency, SplitType } from '@prisma/client';
import { format } from 'date-fns';
import { type TFunction } from 'i18next';

import {
  INVITE_LIMIT_MESSAGE,
  NOTE_LIMIT_MESSAGE,
  PHOTOS_PAUSED_MESSAGE,
  PHOTO_LIMIT_MESSAGE,
  PHOTO_REFUSED_MESSAGE,
  RECEIPTS_PAUSED_MESSAGE,
  RECEIPT_DAY_LIMIT_MESSAGE,
  RECEIPT_MONTH_LIMIT_MESSAGE,
} from '~/lib/constants';

import {
  DECIMALS_MESSAGE,
  type DefaultSplit,
  MEMBERS_CHANGED_MESSAGE,
  PERCENTAGE_SUM_MESSAGE,
  SPLIT_WAITING_MESSAGE,
  joinNames,
} from './defaultSplit';
import { AMOUNT_TOO_LARGE_MESSAGE, MAX_AMOUNT_CENTS } from './numbers';
import { type LocalDate, describeSchedule, formatScheduleDate, toDbDate } from './recurrence';
import { NO_OTHER_PERSON_MESSAGE } from './splits';

/**
 * Shared validation code (also used by the server and the app) returns English messages. These
 * are the ones the web shows, with their translation keys; anything else is shown as it is.
 */
const KNOWN_MESSAGES: Record<string, string> = {
  [MEMBERS_CHANGED_MESSAGE]: 'errors.members_changed',
  [DECIMALS_MESSAGE]: 'errors.decimals',
  [PERCENTAGE_SUM_MESSAGE]: 'errors.percentage_sum',
  [SPLIT_WAITING_MESSAGE]: 'add.split_waiting',
  'Use a value from 0 to 1,000,000.': 'errors.share_range',
  'Include or leave out each member.': 'errors.include_or_leave_out',
  'Include at least one member.': 'errors.include_one_member',
  'Give at least one member a share.': 'errors.give_one_share',
  [NO_OTHER_PERSON_MESSAGE]: 'errors.no_other_person',
  [RECEIPT_DAY_LIMIT_MESSAGE]: 'errors.receipt_day_limit',
  [RECEIPT_MONTH_LIMIT_MESSAGE]: 'errors.receipt_month_limit',
  [RECEIPTS_PAUSED_MESSAGE]: 'errors.receipts_paused',
  [NOTE_LIMIT_MESSAGE]: 'expense.note_limit',
  [INVITE_LIMIT_MESSAGE]: 'errors.invite_limit',
  [PHOTO_REFUSED_MESSAGE]: 'photos.refused',
  [PHOTO_LIMIT_MESSAGE]: 'photos.limit',
  [PHOTOS_PAUSED_MESSAGE]: 'photos.paused',
  // Several payers (src/utils/multiPayer.ts and the add form)
  'Paid amounts must add up to the expense amount': 'errors.paid_sum',
  'Choose who paid': 'split.no_payer',
  'Repeating expenses can only have one payer for now': 'errors.repeating_one_payer',
  // Settle up destinations (src/utils/settleUp.ts)
  'All balances': 'settle.all_balances',
  'Paying it all settles every group too': 'settle.all_balances_hint',
  'A group you left': 'settle.group_you_left',
  'Not in this group anymore': 'settle.left_group_hint',
  'This group is archived': 'settle.archived_group_hint',
};

export const translateMessage = (t: TFunction, message: string, language: string) => {
  if (AMOUNT_TOO_LARGE_MESSAGE === message) {
    return t('errors.amount_too_large', {
      max: (MAX_AMOUNT_CENTS / 100).toLocaleString('en' === language ? 'en-US' : language, {
        minimumFractionDigits: 2,
      }),
    });
  }
  const key = KNOWN_MESSAGES[message];
  return key ? t(key) : message;
};

/** "A, B and C", in the language's own style ("A, B e C"). English keeps its existing wording. */
export const formatNames = (names: string[], language: string) =>
  'en' === language || typeof Intl.ListFormat === 'undefined'
    ? joinNames(names)
    : new Intl.ListFormat(language, { type: 'conjunction' }).format(names);

/** `getDefaultSplitNote`, translated. */
export const translateDefaultSplitNote = (
  t: TFunction,
  language: string,
  split: Pick<DefaultSplit, 'splitType'>,
  added: string[],
  outdated: boolean,
) => {
  if (outdated) {
    return t('add.default_split_outdated');
  }
  if (!added.length) {
    return undefined;
  }
  const values = { names: formatNames(added, language), count: added.length };
  return SplitType.EQUAL === split.splitType
    ? t('add.default_split_added_equal', values)
    : t('add.default_split_added_share', values);
};

/** `describeSchedule`, translated: "Every month on the 31st". */
export const translateSchedule = (
  t: TFunction,
  language: string,
  frequency: RecurringFrequency,
  start: LocalDate,
) => {
  const date = toDbDate(start);
  switch (frequency) {
    case RecurringFrequency.DAILY:
      return t('recurrence.every_day');
    case RecurringFrequency.LAST_DAY_OF_MONTH:
      return t('recurrence.last_day_of_month');
    case RecurringFrequency.WEEKLY:
      return t('recurrence.every_week_on', {
        weekday: new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(
          date,
        ),
      });
    case RecurringFrequency.MONTHLY:
      return t('recurrence.every_month_on', { day: start.day });
    case RecurringFrequency.YEARLY:
      return t('recurrence.every_year_on', {
        date:
          'en' === language
            ? describeSchedule(frequency, start).replace('Every year on ', '')
            : new Intl.DateTimeFormat(language, {
                month: 'long',
                day: 'numeric',
                timeZone: 'UTC',
              }).format(date),
      });
  }
};

/** `formatScheduleDate` in the language: "30 Nov 2026". */
export const translateScheduleDate = (language: string, date: LocalDate) =>
  'en' === language
    ? formatScheduleDate(date)
    : new Intl.DateTimeFormat(language, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(toDbDate(date));

/** "30 Nov 2026" in English as before, else the language's medium date. */
export const formatDayMonthYear = (language: string, date: Date) =>
  'en' === language
    ? format(date, 'dd MMM yyyy')
    : new Intl.DateTimeFormat(language, { day: '2-digit', month: 'short', year: 'numeric' }).format(
        date,
      );

/** "Nov 30, 2026" in English as before, else the language's medium date. */
export const formatMonthDayYear = (language: string, date: Date) =>
  'en' === language
    ? format(date, 'MMM dd, yyyy')
    : new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short', year: 'numeric' }).format(
        date,
      );

/**
 * The locale for Intl dates: in English, the browser's own (en-GB and en-AU stay day-first);
 * otherwise the chosen language.
 */
export const dateLocale = (language: string) => ('en' === language ? undefined : language);
