import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseReceiptTotal } from '~/components/Site/receipt';
import { parseAmount, toInputAmount } from '~/lib/tools/money';
import {
  groupAmountText,
  parseAmountText,
  toAmountText,
  ungroupAmountText,
} from '~/utils/amountInput';
import { parsePaidCents } from '~/utils/payerDraft';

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
    // Could be thousands or decimals: the locale decides
    ['1,500', 'USD', 1500, 1.5],
    ['1.500', 'USD', 1.5, 1500],
    ['1,500', 'KWD', 1500, 1.5],
    ['1.500', 'KWD', 1.5, 1500],
    // Three decimals
    ['0,125', 'KWD', 0.125, 0.125],
    ['0.125', 'KWD', 0.125, 0.125],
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
    assert.equal(parseAmount('0,125', 'KWD', US), 125);
    assert.equal(parseAmount('1,500', 'KWD', US), 1_500_000);
    assert.equal(parseAmount('1,500', 'USD', US), 150_000);
    assert.equal(parseAmount('1.500', 'JPY', US), 1500);
    assert.equal(parseAmount('1.005', 'USD', US), 101);
    assert.equal(parseAmount('-5', 'USD', US), 0);
    assert.equal(parseAmount('1,2345', 'USD', US), 0);
  });

  void it('uses the same rules for payers and the homepage receipt', () => {
    assert.equal(parsePaidCents('1,234.50'), 123450);
    assert.equal(parsePaidCents('12.345'), null);
    assert.equal(parseReceiptTotal('1,234.50'), 123450);
  });
});

void describe('amounts put in an input', () => {
  void it('read back as the same amount in every locale', () => {
    [US, DE, 'fr-FR', 'de-CH', 'en-IN'].forEach((locale) => {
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
