import { LANGUAGES } from './generated';

export type LanguageCode = (typeof LANGUAGES)[number]['code'];

/** A picked language, or `system` to follow the phone's language. */
export type LanguageSetting = LanguageCode | 'system';

/** The fields of expo-localization's `Locale` used here. */
interface DeviceLocale {
  /** The preferred language as set, e.g. `pt-PT`, or `pt` with no region. */
  languageTag: string;
  languageCode: string | null;
  /**
   * The language's own region (`pt-PT` -> `PT`), or the phone's region setting when the language
   * has none. `regionCode` is always the region setting, so it isn't used for the variant.
   */
  languageRegionCode: string | null;
}

// Portuguese outside Brazil follows the European spelling
const EUROPEAN_PORTUGUESE_REGIONS = new Set(['PT', 'AO', 'MZ', 'CV', 'GW', 'ST', 'TL', 'MO']);

const find = (code: string) =>
  LANGUAGES.find((language) => language.code.toLowerCase() === code.toLowerCase())?.code;

const matchOne = ({ languageTag, languageCode, languageRegionCode }: DeviceLocale) => {
  const language = languageCode?.toLowerCase();
  const region = languageRegionCode?.toUpperCase();
  if (!language) {
    return find(languageTag);
  }

  if ('pt' === language) {
    return region && EUROPEAN_PORTUGUESE_REGIONS.has(region) ? find('pt-PT') : find('pt-BR');
  }

  // es-MX, es-AR, ...; other Spanish regions get Spain's
  return (
    (region ? find(`${language}-${region}`) : undefined) ?? find(languageTag) ?? find(language)
  );
};

/** The first of the phone's preferred languages that the app has, in the phone's order. */
export const matchLanguage = (locales: DeviceLocale[]): LanguageCode | undefined =>
  locales.map(matchOne).find((code) => undefined !== code);
