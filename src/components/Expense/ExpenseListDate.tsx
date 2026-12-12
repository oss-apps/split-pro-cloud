import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatMonthHeader, getDateColumn } from '~/utils/dates';
import { dateLocale } from '~/utils/i18nMessages';

export const MonthHeader: React.FC<{ date: Date }> = ({ date }) => {
  const { i18n } = useTranslation();
  return (
    <p className="px-2 pt-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
      {formatMonthHeader(date, undefined, dateLocale(i18n.language))}
    </p>
  );
};

export const DateColumn: React.FC<{ date: Date }> = ({ date }) => {
  const { i18n } = useTranslation();
  return (
    <div className="text-xs text-muted-foreground">
      {getDateColumn(date, dateLocale(i18n.language)).map((part) => (
        <div className="text-center" key={part}>
          {part}
        </div>
      ))}
    </div>
  );
};
