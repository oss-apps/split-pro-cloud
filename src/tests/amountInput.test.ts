import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseReceiptTotal } from '~/components/Site/receipt';
import { CURRENCIES } from '~/lib/currency';
import { isUnreadableInput, parseAmount, toInputAmount } from '~/lib/tools/money';
import {
  type AmountInputOptions,
  enterAmount,
  groupAmountText,
  isUnreadableAmount,
  leaveAmountText,
  parseAmountText,
  toAmountText,
  ungroupAmountText,
} from '~/utils/amountInput';
import { parsePaidCents } from '~/utils/payerDraft';

import {
  AMOUNT_CASES,
  CASE_LOCALES,
  COMMA_DECIMALS,
  FULL_AMOUNTS,
  TYPED_CURRENCIES,
  TYPED_LOCALES,
  expectedIn,
} from './fixtures/amountCases';

const [US, DE] = ['en-US', 'de-DE'];

void describe('reading typed and pasted amounts', () => {
  const cases: [text: string, currency: string, enUS: number | null, deDE: number | null][] = [
    // Clear on their own: the same in every locale
    ['1234.5', 'USD', 1234.5, 1234.5],
    ['1,234.50', 'USD', 1234.5, 1234.5],
    ['1.234,50', 'USD', 1234.5, 1234.5],
    ['1,234,567', 'USD', 1234567, 1234567],
    ['1.234.567', 'USD', 1234567, 1234567],
    ['12,34,567.25', 'INR', 1234567.25, 1234567.25],
    ['1 234,56', 'EUR', 1234.56, 1234.56],
    ["1'234.50", 'CHF', 1234.5, 1234.5],
    ['12,50', 'USD', 12.5, 12.5],
    ['12.50', 'USD', 12.5, 12.5],
    ['-1,234.50', 'USD', -1234.5, -1234.5],
    ['$1,234.50', 'USD', 1234.5, 1234.5],
    ['1.234,50 €', 'EUR', 1234.5, 1234.5],
    // Could be thousands or decimals: only read when the currency and the locale agree
    ['1,500', 'USD', 1500, null],
    ['1.500', 'USD', null, 1500],
    ['1,500', 'KWD', null, 1.5],
    ['1.500', 'KWD', 1.5, null],
    // Three decimals
    ['0,125', 'KWD', null, 0.125],
    ['0.125', 'KWD', 0.125, null],
    ['1234.567', 'KWD', 1234.567, null],
    ['1,234.567', 'KWD', 1234.567, 1234.567],
    // No decimals, so always thousands
    ['1,500', 'JPY', 1500, 1500],
    ['1.500', 'JPY', 1500, 1500],
    // Never guessed
    ['1,2345', 'USD', null, 1.2345],
    ['1.2345', 'USD', 1.2345, null],
    ['1.2.3', 'USD', null, null],
    ['1,23,4', 'USD', null, null],
    ['12 34', 'USD', null, null],
    ['5k', 'USD', null, null],
    ['1e5', 'USD', null, null],
    ['', 'USD', null, null],
    ['-', 'USD', null, null],
    ['.', 'USD', null, null],
  ];

  cases.forEach(
    ([text, currency, enUS, deDE]) =>
      void it(`${currency} "${text}" is ${enUS} in en-US and ${deDE} in de-DE`, () => {
        assert.equal(parseAmountText(text, { currency, locale: US }), enUS);
        assert.equal(parseAmountText(text, { currency, locale: DE }), deDE);
      }),
  );

  void it('uses the same rules in Quick Split, in minor units', () => {
    assert.equal(parseAmount('0.125', 'KWD', US), 125);
    assert.equal(parseAmount('0,125', 'KWD', DE), 125);
    assert.equal(parseAmount('0,125', 'KWD', US), 0);
    assert.equal(parseAmount('12,50', 'USD', US), 1250);
    assert.equal(parseAmount('1,500', 'KWD', US), 0);
    assert.equal(parseAmount('1,500', 'USD', US), 150_000);
    assert.equal(parseAmount('1.500', 'JPY', US), 1500);
    // Stored in whole dinars: read as 1.5 it would become 2
    [US, DE, 'en-IN', 'ar-IQ', 'fr-FR'].forEach((locale) =>
      ['1,500', '1.500', '12.500'].forEach((text) => {
        assert.equal(parseAmount(text, 'IQD', locale), 0, `${text} in ${locale}`);
        assert.equal(isUnreadableInput(text, 'IQD', locale), true, `${text} in ${locale}`);
      }),
    );
    assert.equal(parseAmount('25,000,000', 'IQD', US), 25_000_000);
    assert.equal(isUnreadableInput('', 'IQD', US), false);
    assert.equal(parseAmount('1.005', 'USD', US), 0);
    assert.equal(parseAmount('0.125', 'USD', US), 13);
    assert.equal(parseAmount('-5', 'USD', US), 0);
    assert.equal(parseAmount('1,2345', 'USD', US), 0);
  });

  void it('uses the same rules for payers and the homepage receipt', () => {
    assert.equal(parsePaidCents('1,234.50'), 123450);
    assert.equal(parsePaidCents('12.345'), null);
    assert.equal(parseReceiptTotal('1,234.50', 'USD'), 123450);
  });
});

void describe('the table of amounts', () => {
  AMOUNT_CASES.forEach((amountCase) =>
    CASE_LOCALES.forEach((locale, index) => {
      const { text, currency } = amountCase;
      const expected = expectedIn(amountCase, index);
      void it(`${currency} "${text}" is ${expected ?? 'refused'} in ${locale}`, () => {
        const options = { currency, locale };
        assert.equal(parseAmountText(text, options), expected);
        assert.equal(isUnreadableAmount(text, options), null === expected);
      });
    }),
  );

  void it('allows a decimal comma at every key, in every locale', () => {
    LOCALES.forEach(([locale]) =>
      COMMA_DECIMALS.forEach(({ text }) => {
        for (let end = 1; end <= text.length; end += 1) {
          const typed = text.slice(0, end);
          for (const currency of ['USD', 'EUR', 'KWD']) {
            const options = { currency, locale };
            assert.equal(isUnreadableAmount(typed, options), false, `${typed} in ${locale}`);
            assert.equal(parseAmountText(typed, options), Number(typed.replace(',', '.')), typed);
          }
        }
      }),
    );
  });
});

/** Types a text key by key: each key hands the field what it holds plus the key. */
const typeText = (text: string, options: AmountInputOptions) =>
  [...text].reduce((field, key) => enterAmount(field.amountStr + key, options), {
    amountStr: '',
    amount: 0,
  });

void describe('typing gives what pasting gives', () => {
  TYPED_LOCALES.forEach((locale) =>
    TYPED_CURRENCIES.forEach(
      (currency) =>
        void it(`${currency} in ${locale}, key by key`, () => {
          const options = { currency, locale };
          const texts = [
            ...FULL_AMOUNTS.map(([text]) => text),
            ...AMOUNT_CASES.map(({ text }) => text),
            '1,2345',
            '1.2.3',
          ];
          texts.forEach((text) => {
            const typed = typeText(text, options);
            assert.equal(typed.amountStr, text);
            assert.deepEqual(typed, enterAmount(text, options), text);
          });
          FULL_AMOUNTS.forEach(([text, value]) => {
            assert.equal(typeText(text, options).amount, value, text);
            assert.equal(isUnreadableAmount(text, options), false, text);
          });
        }),
    ),
  );

  void it('rounds to the cents that are saved only when the field is left', () => {
    const options = { currency: 'KWD', locale: US };
    assert.deepEqual(typeText('12.345', options), { amountStr: '12.345', amount: 12.35 });
    assert.equal(leaveAmountText('12.345', options), '12.35');
    assert.equal(leaveAmountText('12,345', { currency: 'KWD', locale: DE }), '12,35');
    assert.equal(leaveAmountText('12.50', options), '12.50');
    // Refused, so it stays to be fixed
    assert.equal(leaveAmountText('12.345', { currency: 'USD', locale: US }), '12.345');
    // Less than a cent saves nothing
    assert.deepEqual(typeText('0.001', options), { amountStr: '0.001', amount: 0 });
  });
});

void describe('currency marks', () => {
  const cases: [text: string, currency: string, value: number | null][] = [
    // The dot belongs to the abbreviation
    ['kr.500', 'DKK', 500],
    ['kr. 500', 'DKK', 500],
    ['500 kr.', 'DKK', 500],
    ['kr.12,50', 'DKK', 12.5],
    ['-kr.500', 'DKK', -500],
    ['Bs.500', 'BOB', 500],
    ['Bs.1.234,56', 'BOB', 1234.56],
    ['Rs.500', 'PKR', 500],
    ...['INR', 'LKR', 'NPR', 'MUR', 'PKR'].flatMap((currency): [string, string, number][] => [
      ['₨ 500', currency, 500],
      ['Rs 500', currency, 500],
      ['Rs. 500', currency, 500],
      ['500 Rs.', currency, 500],
      ['Rs.12,50', currency, 12.5],
    ]),
    ['₹500', 'INR', 500],
    ['£100', 'SDG', 100],
    ['د.ك.\u200f 500', 'KWD', 500],
    ['₽.500', 'RUB', 500],
    // A sign has none
    ['$.50', 'USD', 0.5],
    ['R$ 12,50', 'BRL', 12.5],
    ['12,50 €', 'EUR', 12.5],
    ['usd 12.50', 'USD', 12.5],
    ['$100', 'CAD', 100],
    ['¥100', 'CNY', 100],
    ['₺100', 'TRY', 100],
    // Another currency's code or sign: the amount isn't in this one
    ['12,50 €', 'USD', null],
    ['USD 12.50', 'EUR', null],
    ['EUR 100', 'USD', null],
    ['100 EUR', 'USD', null],
    ['-€100', 'USD', null],
    ['$100', 'EUR', null],
    ['£100', 'USD', null],
    ['₨ 500', 'USD', null],
    ['Rs. 500', 'USD', null],
    ['₹500', 'PKR', null],
    ['CAD 100', 'USD', null],
    // Not clear, so refused
    ['USD.50', 'USD', null],
    ['$.500', 'USD', null],
    ['kr,500', 'DKK', null],
    ['kr..50', 'DKK', null],
    ['kr.500', 'USD', null],
    ['5k', 'MMK', null],
  ];
  cases.forEach(
    ([text, currency, value]) =>
      void it(`${currency} "${text}" is ${value ?? 'refused'}`, () => {
        [US, DE, 'da-DK', 'es-BO'].forEach((locale) =>
          assert.equal(parseAmountText(text, { currency, locale }), value, locale),
        );
      }),
  );

  void it("reads every currency's own code and symbols, and refuses every other code", () => {
    const read = (text: string, currency: string) =>
      parseAmountText(text, { currency, locale: US });
    CURRENCIES.forEach(({ code: currency, symbol, symbolNative }) => {
      [currency, symbol, symbolNative].forEach((mark) =>
        assert.equal(read(`${mark} 100`, currency), 100, `${mark} for ${currency}`),
      );
      CURRENCIES.filter(({ code }) => code !== currency).forEach(({ code }) =>
        [`${code} 100`, `100 ${code}`].forEach((text) => {
          assert.equal(read(text, currency), null, `${text} for ${currency}`);
          assert.equal(isUnreadableAmount(text, { currency, locale: US }), true);
          assert.equal(isUnreadableInput(text, currency, US), true);
        }),
      );
    });
  });

  void it('never leaves the dot of an abbreviation as a decimal point', () => {
    CURRENCIES.forEach(({ code, symbol, symbolNative }) =>
      [code, symbol, symbolNative].forEach((mark) =>
        [`${mark}.500`, `${mark.replace(/\.$/, '')}.500`].forEach((text) => {
          const value = parseAmountText(text, { currency: code, locale: US });
          assert.ok(null === value || 500 === value, `${text} ${code}: ${value}`);
        }),
      ),
    );
  });
});

void describe('a lone separator before three digits', () => {
  const cases: [text: string, locale: string, currency: string, value: number | null][] = [
    // Three decimals: only the locale's own decimal point is one, everything else is refused
    ['1.500', 'en-US', 'KWD', 1.5],
    ['1,500', 'en-US', 'KWD', null],
    ['1,500', 'fr-FR', 'TND', 1.5],
    ['1.500', 'fr-FR', 'TND', null],
    ['1.500', 'fr-FR', 'IQD', null],
    ['12.500', 'fr-FR', 'TND', null],
    ['1.000', 'fr-CH', 'KWD', null],
    ['1,000', 'fr-CH', 'KWD', 1],
    ['1,500', 'de-DE', 'KWD', 1.5],
    ['1.500', 'de-DE', 'KWD', null],
    ['12.500', 'de-DE', 'TND', null],
    ['1٫500', 'ar-KW', 'KWD', 1.5],
    ['١٫٥٠٠', 'ar-KW', 'KWD', 1.5],
    ['1.500', 'ar-KW', 'KWD', null],
    ['1,500', 'ar-KW', 'KWD', null],
    ['1٫500', 'en-US', 'KWD', null],
    ['1.500', 'ar-IQ', 'IQD', null],
    ['1,500', 'ar-IQ', 'IQD', null],
    // These can only be thousands
    ['1 500', 'fr-FR', 'TND', 1500],
    ['١٬٥٠٠', 'ar-KW', 'KWD', 1500],
    // Two decimals: only thousands, as the locale groups them
    ['12.500', 'de-DE', 'EUR', 12500],
    ['12.500', 'fr-FR', 'EUR', null],
    ['12.500', 'pl-PL', 'PLN', null],
    ['12.500', 'en-ZA', 'ZAR', null],
    ['1,500', 'de-CH', 'CHF', null],
    ['1,500', 'ar-EG', 'EGP', null],
    ['1٫500', 'ar-EG', 'EGP', null],
    // No decimals
    ['12.500', 'fr-FR', 'JPY', 12500],
    ['1٫500', 'ar-KW', 'JPY', null],
    // Never two decimal points
    ['1٫234٫567', 'ar-KW', 'KWD', null],
    ['1٫234.5', 'ar-KW', 'KWD', null],
  ];
  cases.forEach(
    ([text, locale, currency, value]) =>
      void it(`${currency} "${text}" is ${value} in ${locale}`, () =>
        assert.equal(parseAmountText(text, { currency, locale }), value)),
  );
});

/** How each locale writes amounts, by hand, so the rules aren't checked against themselves. */
const LOCALES: [locale: string, decimal: string, group: string][] = [
  ['en-US', '.', ','],
  ['en-GB', '.', ','],
  ['en-IN', '.', ','],
  ['es-MX', '.', ','],
  ['de-CH', '.', '’'],
  ['de-DE', ',', '.'],
  ['es-ES', ',', '.'],
  ['it-IT', ',', '.'],
  ['nl-NL', ',', '.'],
  ['pt-BR', ',', '.'],
  ['id-ID', ',', '.'],
  ['de-AT', ',', ' '],
  ['fr-FR', ',', ' '],
  ['fr-CH', ',', ' '],
  ['pl-PL', ',', ' '],
  ['pt-PT', ',', ' '],
  ['sv-SE', ',', ' '],
  ['cs-CZ', ',', ' '],
  ['hu-HU', ',', ' '],
  ['en-ZA', ',', ' '],
  ['ar-KW', '٫', '٬'],
  ['ar-IQ', '٫', '٬'],
];
const CURRENCY_DECIMALS = { USD: 2, EUR: 2, JPY: 0, KWD: 3, TND: 3, IQD: 3 };

void describe('every locale and currency', () => {
  LOCALES.forEach(([locale, decimal, group]) =>
    Object.entries(CURRENCY_DECIMALS).forEach(([currency, decimals]) => {
      const options = { currency, locale };
      const read = (text: string) => parseAmountText(text, options);

      void it(`${locale} ${currency}: a lone separator changes the size only as thousands`, () => {
        for (const separator of ['.', ',']) {
          for (const [whole, fraction] of [
            ['1', '500'],
            ['12', '500'],
            ['999', '999'],
          ] as const) {
            const thousands = Number(whole + fraction);
            const small = Number(`${whole}.${fraction}`);
            const isGroup = separator === group;
            const expected =
              0 === decimals
                ? thousands
                : 3 === decimals
                  ? separator === decimal
                    ? small
                    : null
                  : isGroup
                    ? thousands
                    : null;
            assert.equal(read(`${whole}${separator}${fraction}`), expected, whole + separator);
          }
          assert.equal(read(`12${separator}5`), 12.5);
          assert.equal(read(`12${separator}50`), 12.5);
          const isRefused = 3 === decimals && separator !== decimal;
          assert.equal(read(`0${separator}125`), isRefused ? null : 0.125);
        }
      });

      void it(`${locale} ${currency}: typing digit by digit never jumps`, () => {
        const typed = `1234${decimal}56`;
        for (let end = 1; end <= typed.length; end += 1) {
          const text = typed.slice(0, end);
          assert.equal(read(text), Number(text.replace(decimal, '.')), text);
        }
        assert.equal(read(`1${group}234${group}567${decimal}5`), 1234567.5);
      });

      void it(`${locale} ${currency}: leaving the field at any key keeps the amount`, () => {
        for (const typed of [
          '1234567',
          '12.500',
          '12,500',
          '12٫500',
          '1,234,567.89',
          '1.234.567,89',
        ]) {
          for (let end = 1; end <= typed.length; end += 1) {
            const text = typed.slice(0, end);
            const plain = ungroupAmountText(text, options);
            assert.equal(read(plain), read(text), text);
            // Only shown, not read back: for KWD `1,500` could be either
            const shown = read(groupAmountText(plain, options));
            assert.ok(null === shown || read(text) === shown, text);
          }
        }
      });
    }),
  );
});

void describe('amounts put in an input', () => {
  void it('are written with the decimal point of the locale', () => {
    assert.equal(toInputAmount(1234, 'KWD', 'ar-KW'), '1٫234');
    assert.equal(toInputAmount(1234, 'KWD', 'fr-FR'), '1,234');
    assert.equal(leaveAmountText('١٢٫٣٤٥', { currency: 'KWD', locale: 'ar-KW' }), '12٫35');
    assert.equal(groupAmountText('1234.50', { currency: 'KWD', locale: 'ar-KW' }), '1٬234٫50');
  });

  void it('read back as the same amount in every locale', () => {
    LOCALES.forEach(([locale]) => {
      for (const [minor, currency] of [
        [1234, 'KWD'],
        [1_234_567, 'KWD'],
        [123456, 'USD'],
        [1500, 'JPY'],
      ] as const) {
        const text = toInputAmount(minor, currency, locale);
        assert.equal(parseAmount(text, currency, locale), minor, `${text} in ${locale}`);
      }
      const options = { currency: 'EUR', locale };
      const text = toAmountText(1234567.89, locale);
      assert.equal(ungroupAmountText(groupAmountText(text, options), options), text);
    });
  });
});
