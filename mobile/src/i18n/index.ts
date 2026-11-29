// Loads the Intl.PluralRules polyfill and its locale data before i18next starts.
import { LANGUAGES, translations } from './generated';

import { getLocales } from 'expo-localization';
import i18n, { changeLanguage } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { create } from 'zustand';

import { storage } from '@/lib/storage';

import en from './locales/en.json';
import { type LanguageCode, type LanguageSetting, matchLanguage } from './languages';

export { LANGUAGES };
export type { LanguageCode, LanguageSetting };

/**
 * English is the app's own (en.json) and the fallback for every missing key. The other languages
 * reuse the self-hosted app's Weblate translations where a string means the same; see
 * scripts/i18n/generate.mjs. They're generated, so don't edit them by hand.
 */
export const resources = {
  en: { translation: en },
  ...Object.fromEntries(
    Object.entries(translations).map(([code, catalog]) => [code, { translation: catalog }]),
  ),
};

const LANGUAGE_KEY = 'splitpro.language';

/** The language the phone is set to, if the app has it; English otherwise. */
export const getDeviceLanguage = (): LanguageCode => matchLanguage(getLocales()) ?? 'en';

/** Locale for numbers and dates: the phone's own, unless the app shows another language. */
export const getDeviceLocale = () => {
  const deviceTag = getLocales()[0]?.languageTag ?? 'en-US';
  const language = i18n.language ?? 'en';
  return deviceTag.split('-')[0] === language.split('-')[0] ? deviceTag : language;
};

const resolve = (setting: LanguageSetting): LanguageCode =>
  'system' === setting ? getDeviceLanguage() : setting;

const isLanguage = (value: string | null): value is LanguageCode =>
  LANGUAGES.some((language) => language.code === value);

/** What the Account screen shows: a picked language, or `system` to follow the phone. */
export const useLanguageSetting = create<{ setting: LanguageSetting }>(() => ({
  setting: 'system',
}));

/** Switches the app's language and saves it on this device (`system` follows the phone). */
export const setLanguageSetting = async (setting: LanguageSetting) => {
  useLanguageSetting.setState({ setting });
  await changeLanguage(resolve(setting));
  if ('system' === setting) {
    await storage.removeItem(LANGUAGE_KEY);
  } else {
    await storage.setItem(LANGUAGE_KEY, setting);
  }
};

// eslint-disable-next-line import/no-named-as-default-member -- i18next's documented setup
void i18n.use(initReactI18next).init({
  resources,
  lng: getDeviceLanguage(),
  fallbackLng: 'en',
  // Hermes' Intl has the polyfilled rules for these
  supportedLngs: LANGUAGES.map((language) => language.code),
  interpolation: { escapeValue: false },
});

/** Applies the language saved on this device. The root layout keeps the splash up until it's done. */
export const savedLanguageLoaded: Promise<void> = storage
  .getItem(LANGUAGE_KEY)
  .then(async (saved) => {
    if (isLanguage(saved)) {
      useLanguageSetting.setState({ setting: saved });
      await changeLanguage(saved);
    }
  })
  .catch(console.warn);

export default i18n;
