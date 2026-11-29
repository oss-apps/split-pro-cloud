import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

/** Currency names in the app's language (from the browser's Intl data); English otherwise. */
export const useCurrencyName = () => {
  const { i18n } = useTranslation();
  const language = i18n.language;

  return useMemo(() => {
    let names: Intl.DisplayNames | undefined;
    try {
      names =
        'en' === language ? undefined : new Intl.DisplayNames([language], { type: 'currency' });
    } catch {
      names = undefined;
    }
    return (code: string, englishName: string) => {
      const name = names?.of(code);
      return name && name !== code ? name : englishName;
    };
  }, [language]);
};
