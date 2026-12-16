// Loads the Intl.PluralRules polyfill and its locale data before i18next starts.
import { LANGUAGES, loaders } from './generated';

import { getLocales, useLocales } from 'expo-localization';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import i18n, { changeLanguage } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { create } from 'zustand';

import { storage } from '@/lib/storage';

import en from './locales/en.json';
import empty from './locales/empty.en.json';
import shortcuts from './locales/shortcuts.en.json';
import { type LanguageCode, type LanguageSetting, matchLanguage } from './languages';

export { LANGUAGES };
export type { LanguageCode, LanguageSetting };

type Catalog = { [key: string]: string | Catalog };

const deepMerge = (base: Catalog, over: Catalog): Catalog =>
  Object.entries(over).reduce<Catalog>(
    (out, [key, value]) => {
      const current = out[key];
      out[key] =
        'object' === typeof value && 'object' === typeof current
          ? deepMerge(current, value)
          : value;
      return out;
    },
    { ...base },
  );

/**
 * English is the app's own (en.json) and the fallback for every key. Each other language is the
 * self-hosted app's Weblate translations where a string means the same (locales/upstream, from
 * scripts/i18n/generate.mjs) plus ours for the rest (locales/cloud). See scripts/i18n/README.md.
 * Only English and the language in use are loaded; the others when picked.
 */
export const loadCatalog = (code: string): Catalog => {
  const load = loaders[code];
  if (!load) {
    return {};
  }
  const { upstream, cloud } = load();
  // Ours win over upstream's, so a reviewed override is possible
  return deepMerge(upstream, cloud);
};

/** Adds a language's strings to i18next if they aren't there yet. */
const ensureLoaded = (code: string) => {
  if ('en' !== code && !i18n.hasResourceBundle(code, 'translation')) {
    i18n.addResourceBundle(code, 'translation', loadCatalog(code), true, true);
  }
};

const switchTo = async (code: string) => {
  ensureLoaded(code);
  if (code !== i18n.language) {
    await changeLanguage(code);
  }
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
  await switchTo(resolve(setting));
  if ('system' === setting) {
    await storage.removeItem(LANGUAGE_KEY);
  } else {
    await storage.setItem(LANGUAGE_KEY, setting);
  }
};

const initialLanguage = getDeviceLanguage();

// eslint-disable-next-line import/no-named-as-default-member -- i18next's documented setup
void i18n.use(initReactI18next).init({
  resources: {
    // The app-icon prototype uses the English fallback in every locale.
    en: { translation: { ...en, empty }, shortcuts },
    ...('en' === initialLanguage
      ? {}
      : { [initialLanguage]: { translation: loadCatalog(initialLanguage) } }),
  },
  lng: initialLanguage,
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
      await switchTo(saved);
    }
  })
  .catch(console.warn);

/**
 * While the setting follows the phone, switches when the phone's language changes: on a locale
 * change event (useLocales re-renders) and when the app comes back to the foreground.
 */
export const useFollowPhoneLanguage = () => {
  const locales = useLocales();
  const languageTag = locales[0]?.languageTag;

  useEffect(() => {
    const follow = () => {
      if ('system' === useLanguageSetting.getState().setting) {
        switchTo(getDeviceLanguage()).catch(console.warn);
      }
    };
    follow();
    const subscription = AppState.addEventListener('change', (state) => {
      if ('active' === state) {
        follow();
      }
    });
    return () => subscription.remove();
  }, [languageTag]);
};

export default i18n;
