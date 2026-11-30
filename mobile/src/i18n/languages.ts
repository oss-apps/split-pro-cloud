import { type PreferredLocale, matchLanguage as matchPreferred } from '~/utils/languageMatch';

import { LANGUAGES } from './generated';

export type LanguageCode = (typeof LANGUAGES)[number]['code'];

/** A picked language, or `system` to follow the phone's language. */
export type LanguageSetting = LanguageCode | 'system';

const CODES = LANGUAGES.map((language) => language.code);

/**
 * The first of the phone's preferred languages that the app has, in the phone's order. Shared
 * with the web (src/utils/languageMatch.ts): pt-PT and pt-AO get European Portuguese, other
 * Portuguese gets Brazilian; es-MX/es-AR their own Spanish, other Spanish Spain's. Uses
 * expo-localization's `languageRegionCode` (the language's region), not the region setting.
 */
export const matchLanguage = (locales: PreferredLocale[]): LanguageCode | undefined =>
  matchPreferred(locales, CODES);
