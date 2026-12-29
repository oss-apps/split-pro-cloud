import { Check, Repeat } from 'lucide-react';
import React from 'react';

import { useAddExpenseStore } from '~/store/addStore';
import {
  RECURRING_FREQUENCIES,
  getFirstOccurrence,
  getLocalDate,
  getNextOccurrence,
} from '~/utils/recurrence';
import { translateSchedule, translateScheduleDate } from '~/utils/i18nMessages';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/button';
import { AppDrawer, DrawerClose } from '../ui/drawer';

/** The device's time zone, which a new rule's dates start in. */
export const getDeviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export const RepeatInput: React.FC = () => {
  const { t, i18n } = useTranslation();
  const recurrence = useAddExpenseStore((s) => s.recurrence);
  const loadedRecurrence = useAddExpenseStore((s) => s.loadedRecurrence);
  const expenseDate = useAddExpenseStore((s) => s.expenseDate);
  const { setRecurrence } = useAddExpenseStore((s) => s.actions);

  const timeZone = getDeviceTimeZone();
  const today = getLocalDate(new Date(), timeZone);
  const start = expenseDate ? getLocalDate(expenseDate, timeZone) : today;

  return (
    <AppDrawer
      trigger={
        <Button variant="ghost" className="justify-start px-0 font-normal">
          <Repeat className="mr-2 h-5 w-5 text-brand" />
          {recurrence ? t(`recurrence.short.${recurrence}`) : t('recurrence.repeat')}
        </Button>
      }
      title={t('recurrence.repeat')}
      className="h-[70vh]"
    >
      <div className="flex flex-col">
        {[null, ...RECURRING_FREQUENCIES].map((option) => (
          <DrawerClose
            key={option ?? 'none'}
            className="flex items-center justify-between rounded-md px-2 py-3 text-left"
            onClick={() => setRecurrence(option)}
          >
            <div>
              <p>
                {option
                  ? translateSchedule(t, i18n.language, option, start)
                  : t('recurrence.dont_repeat')}
              </p>
              {/* An expense that already repeats keeps its series' dates, so there's no preview. */}
              {option && !loadedRecurrence ? (
                <p className="text-xs text-muted-foreground">
                  {t('recurrence.next_on', {
                    date: translateScheduleDate(
                      i18n.language,
                      // A saved expense was added already, whatever its date
                      undefined === loadedRecurrence
                        ? getFirstOccurrence(option, start, today)
                        : getNextOccurrence(option, start, start, today),
                    ),
                  })}
                </p>
              ) : null}
            </div>
            {option === recurrence ? <Check className="h-5 w-5 text-brand" /> : null}
          </DrawerClose>
        ))}
      </div>
    </AppDrawer>
  );
};
