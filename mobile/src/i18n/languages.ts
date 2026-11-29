import { LANGUAGES } from './generated';

export type LanguageCode = (typeof LANGUAGES)[number]['code'];

/** A picked language, or `system` to follow the phone's language. */
export type LanguageSetting = LanguageCode | 'system';

interface DeviceLocale {
  languageTag: string;
  languageCode: string | null;
  regionCode: string | null;
}

// Portuguese outside Brazil follows the European spelling
const EUROPEAN_PORTUGUESE_REGIONS = new Set(['PT', 'AO', 'MZ', 'CV', 'GW', 'ST', 'TL', 'MO']);

const find = (code: string) =>
  LANGUAGES.find((language) => language.code.toLowerCase() === code.toLowerCase())?.code;

const matchOne = ({ languageTag, languageCode, regionCode }: DeviceLocale) => {
  const language = languageCode?.toLowerCase();
  const region = regionCode?.toUpperCase();
  if (!language) {
    return find(languageTag);
  }

  if ('pt' === language) {
    return region && EUROPEAN_PORTUGUESE_REGIONS.has(region) ? find('pt-PT') : find('pt-BR');
  }

  // es-MX, es-AR, ...; other Spanish regions get Spain's
  return (
    find(languageTag) ?? (region ? find(`${language}-${region}`) : undefined) ?? find(language)
  );
};

/** The first of the phone's preferred languages that the app has, in the phone's order. */
export const matchLanguage = (locales: DeviceLocale[]): LanguageCode | undefined =>
  locales.map(matchOne).find((code) => undefined !== code);
