/** A preferred language of the browser or phone. */
export interface PreferredLocale {
  /** As set, e.g. `pt-PT`, or `pt` with no region. */
  languageTag: string;
  languageCode: string | null;
  /** The language's own region (`pt-PT` -> `PT`), else the region setting, if known. */
  languageRegionCode: string | null;
}

// Portuguese outside Brazil follows the European spelling
const EUROPEAN_PORTUGUESE_REGIONS = new Set(['PT', 'AO', 'MZ', 'CV', 'GW', 'ST', 'TL', 'MO']);

/** Splits a BCP 47 tag like `pt-PT` or `zh-Hant-TW` into the fields used here. */
export const parseLanguageTag = (languageTag: string): PreferredLocale => {
  const parts = languageTag.split(/[-_]/);
  const region = parts.slice(1).find((part) => /^([A-Za-z]{2}|\d{3})$/.test(part));
  return {
    languageTag,
    languageCode: parts[0]?.toLowerCase() ?? null,
    languageRegionCode: region?.toUpperCase() ?? null,
  };
};

const matchOne = <T extends string>(locale: PreferredLocale, codes: readonly T[]) => {
  const find = (code: string) => codes.find((c) => c.toLowerCase() === code.toLowerCase());
  const language = locale.languageCode?.toLowerCase();
  const region = locale.languageRegionCode?.toUpperCase();
  if (!language) {
    return find(locale.languageTag);
  }

  if ('pt' === language) {
    return region && EUROPEAN_PORTUGUESE_REGIONS.has(region) ? find('pt-PT') : find('pt-BR');
  }

  // es-MX, es-AR, ...; other Spanish regions get Spain's
  return (
    (region ? find(`${language}-${region}`) : undefined) ??
    find(locale.languageTag) ??
    find(language)
  );
};

/** The first of the preferred languages that we have, in preference order. */
export const matchLanguage = <T extends string>(
  locales: PreferredLocale[],
  codes: readonly T[],
): T | undefined =>
  locales.map((locale) => matchOne(locale, codes)).find((code) => undefined !== code);
