import i18n, { type TFunction } from 'i18next';

import { PHOTOS_PAUSED_MESSAGE, PHOTO_LIMIT_MESSAGE, PHOTO_REFUSED_MESSAGE } from '~/lib/constants';
import {
  DECIMALS_MESSAGE,
  type DefaultSplit,
  MEMBERS_CHANGED_MESSAGE,
  PERCENTAGE_SUM_MESSAGE,
  getDefaultSplitNote,
  joinNames,
} from '~/utils/defaultSplit';
import { type LocalDate, describeSchedule, formatScheduleDate, toDbDate } from '~/utils/recurrence';

/**
 * Text from the code shared with the web (src/utils), which is English. In English these return
 * exactly what the shared helpers say; in other languages, the app's translations.
 */

const currentLanguage = () => i18n.language ?? 'en';
const isEnglish = (language: string) => language.startsWith('en');

/** Why a photo couldn't be saved. */
export const translatePhotoError = (t: TFunction, error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  switch (message) {
    case PHOTO_REFUSED_MESSAGE:
      return t('photos.refused');
    case PHOTO_LIMIT_MESSAGE:
      return t('photos.limit');
    case PHOTOS_PAUSED_MESSAGE:
      return t('photos.paused');
    default:
      return message || t('common.something_went_wrong');
  }
};

/** "A, B and C". */
export const formatNames = (t: TFunction, names: string[], language = currentLanguage()) =>
  isEnglish(language) || 2 > names.length
    ? joinNames(names)
    : `${names.slice(0, -1).join(', ')} ${t('expense.and')} ${names[names.length - 1]}`;

/** `describeSchedule`: "Every month on the 31st". */
export const translateSchedule = (
  t: TFunction,
  frequency: Parameters<typeof describeSchedule>[0],
  start: LocalDate,
  language = currentLanguage(),
) => {
  if (isEnglish(language)) {
    return describeSchedule(frequency, start);
  }
  const date = toDbDate(start);
  switch (frequency) {
    case 'DAILY':
      return t('recurrence.every_day');
    case 'LAST_DAY_OF_MONTH':
      return t('recurrence.last_day_of_month');
    case 'WEEKLY':
      return t('recurrence.every_week_on', {
        weekday: new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(
          date,
        ),
      });
    case 'MONTHLY':
      return t('recurrence.every_month_on', { day: start.day });
    case 'YEARLY':
      return t('recurrence.every_year_on', {
        date: new Intl.DateTimeFormat(language, {
          month: 'long',
          day: 'numeric',
          timeZone: 'UTC',
        }).format(date),
      });
  }
};

/** `formatScheduleDate`: "30 Nov 2026". */
export const translateScheduleDate = (date: LocalDate, language = currentLanguage()) =>
  isEnglish(language)
    ? formatScheduleDate(date)
    : new Intl.DateTimeFormat(language, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(toDbDate(date));

/** `getDefaultSplitNote`, translated. */
export const translateDefaultSplitNote = (
  t: TFunction,
  split: Pick<DefaultSplit, 'splitType'>,
  added: string[],
  outdated: boolean,
  language = currentLanguage(),
) => {
  if (isEnglish(language)) {
    return getDefaultSplitNote(split, added, outdated);
  }
  if (outdated) {
    return t('expense.default_split_outdated');
  }
  if (!added.length) {
    return undefined;
  }
  const values = { names: formatNames(t, added, language), count: added.length };
  return 'EQUAL' === split.splitType
    ? t('expense.default_split_added_equal', values)
    : t('expense.default_split_added_share', values);
};

const SPLIT_ERRORS = {
  [MEMBERS_CHANGED_MESSAGE]: 'groups.errors.members_changed',
  [DECIMALS_MESSAGE]: 'groups.errors.decimals',
  [PERCENTAGE_SUM_MESSAGE]: 'groups.errors.percentage_sum',
  'Use a value from 0 to 1,000,000.': 'groups.errors.share_range',
  'Include or leave out each member.': 'groups.errors.include_or_leave_out',
  'Include at least one member.': 'groups.errors.include_one_member',
  'Give at least one member a share.': 'groups.errors.give_one_share',
} as const;

/** `getDefaultSplitError`'s message, translated; anything unknown as it is. */
export const translateSplitError = (t: TFunction, message: string) => {
  const key = SPLIT_ERRORS[message as keyof typeof SPLIT_ERRORS];
  return key ? t(key) : message;
};
