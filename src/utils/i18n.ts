import i18n, { type BackendModule } from 'i18next';
import type ICUType from 'i18next-icu';
// The ESM build default-imports intl-messageformat, which only resolves under some bundlers.
// @ts-expect-error The CommonJS entry ships an ambient module declaration instead of its own types.
import ICUModule from 'i18next-icu/cjs';
import { useEffect, useState } from 'react';
import { initReactI18next } from 'react-i18next';

import upstreamConfig from '../../scripts/i18n/upstream.json';
import english from '../locales/en/cloud.json';
import { matchLanguage, parseLanguageTag } from './languageMatch';

/**
 * Our English is src/locales/en/cloud.json. Every other language is one generated file,
 * public/locales/<lng>/web.json: the self-hosted app's Weblate translations where a string means
 * the same, plus our own (src/locales/<lng>/cloud.json). See scripts/i18n/README.md.
 */
export const DEFAULT_LANGUAGE = 'en';

const languageNames = upstreamConfig.languageNames as Record<string, string>;

export const SUPPORTED_LANGUAGES = upstreamConfig.languages
  .map((code) => ({ code, name: languageNames[code] ?? code }))
  .sort((a, b) => a.name.localeCompare(b.name));

const CODES = SUPPORTED_LANGUAGES.map((l) => l.code);

export const englishResources = english;

const ICU = ((ICUModule as { default?: unknown }).default ?? ICUModule) as typeof ICUType;

const LANGUAGE_STORAGE_KEY = 'splitpro-language';

const isSupported = (code: string | null): code is string => !!code && CODES.includes(code);

/** The language picked on this device, or null to follow the browser. */
export function getSavedLanguage() {
  if (typeof window === 'undefined') return null;
  try {
    const saved = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return isSupported(saved) ? saved : null;
  } catch {
    return null;
  }
}

/** The first of the browser's languages that we have; English otherwise. */
export function getBrowserLanguage() {
  if (typeof navigator === 'undefined') return DEFAULT_LANGUAGE;
  const tags = navigator.languages?.length ? navigator.languages : [navigator.language];
  return matchLanguage(tags.filter(Boolean).map(parseLanguageTag), CODES) ?? DEFAULT_LANGUAGE;
}

export const getPreferredLanguage = () => getSavedLanguage() ?? getBrowserLanguage();

/** Switches the language and saves the choice; `browser` follows the browser again. */
export async function setLanguageSetting(setting: string) {
  const language = 'browser' === setting ? getBrowserLanguage() : setting;
  await i18n.changeLanguage(language);
  try {
    if ('browser' === setting) {
      window.localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, setting);
    }
  } catch {
    // Private mode: the choice lasts for this session only.
  }
}

// English ships in the bundle; other languages are fetched only when used.
const localeBackend: BackendModule = {
  type: 'backend',
  init: () => undefined,
  read: (language, _namespace, callback) => {
    if (typeof window === 'undefined') {
      callback(null, {});
      return;
    }
    fetch(`/locales/${language}/web.json`)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load ${language}: ${res.status}`);
        return res.json() as Promise<Record<string, unknown>>;
      })
      .then((data) => callback(null, data))
      .catch((error: Error) => callback(error, false));
  },
};

if (!i18n.isInitialized) {
  i18n
    .use(ICU)
    .use(localeBackend)
    .use(initReactI18next)
    .init({
      // The server and the first client render are English, so hydration always matches; the
      // app's language is applied after mount (useAppLanguage).
      lng: DEFAULT_LANGUAGE,
      fallbackLng: DEFAULT_LANGUAGE,
      supportedLngs: CODES,
      load: 'currentOnly',
      resources: { [DEFAULT_LANGUAGE]: { translation: english } },
      partialBundledLanguages: true,
      initAsync: false,
      returnEmptyString: false,
      interpolation: { escapeValue: false },
      react: { useSuspense: false },
    })
    .catch(console.error);

  // Next's router writes <html lang="en"> on route changes (next.config.js has an `i18n` block
  // for the English site), so keep it in step with the app's language.
  const syncLang = () => {
    if (typeof document !== 'undefined' && document.documentElement.lang !== i18n.language) {
      document.documentElement.lang = i18n.language;
    }
  };
  i18n.on('languageChanged', syncLang);
  if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
    new MutationObserver(syncLang).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['lang'],
    });
  }
}

/**
 * Applies the saved or browser language after mount. False until its strings are loaded, so
 * pages can wait instead of flashing English first. Starts false on the server and the client
 * alike, so it never causes a hydration mismatch.
 */
export function useAppLanguage() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const language = getPreferredLanguage();
    if (language === i18n.language) {
      setReady(true);
      return;
    }
    i18n
      .changeLanguage(language)
      .catch(console.error)
      .finally(() => setReady(true));
  }, []);

  return ready;
}

/** Leaves the public site in English after visiting the app. */
export function useEnglishOnly() {
  useEffect(() => {
    if (DEFAULT_LANGUAGE !== i18n.language) {
      i18n.changeLanguage(DEFAULT_LANGUAGE).catch(console.error);
    }
  }, []);
}

export default i18n;
