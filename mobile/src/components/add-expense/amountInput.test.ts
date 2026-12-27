import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SplitType } from '@prisma/client';

import {
  AMOUNT_CASES,
  CASE_LOCALES,
  COMMA_DECIMALS,
  expectedIn,
} from '~/tests/fixtures/amountCases';
import { groupAmountText, isUnreadableAmount, ungroupAmountText } from '~/utils/amountInput';
import { toInteger } from '~/utils/numbers';

import {
  type AmountKey,
  applyAmountKey,
  parseAmountInput,
  sanitizeAmountInput,
  toggleAmountSign,
} from './amountInput';
import { parseSplitValue } from './splitStatus';

test('pasting grouped amounts preserves them, including a refund', () => {
  for (const [text, amount] of [
    ['1,234.56', 1234.56],
    ['1.234,56', 1234.56],
    ['1234,56', 1234.56],
    ['1,234,567', 1234567],
    ['-12,345,678.90', -12345678.9],
    ['Rs. 500', 500],
  ] as const) {
    assert.equal(parseAmountInput(sanitizeAmountInput(text)), amount, text);
  }
  assert.equal(ungroupAmountText('1.234,56'), '1234.56');
  assert.equal(groupAmountText('-12345678.90'), '-12,345,678.90');
});

test('a split adjustment pasted with thousands keeps its size', () => {
  const read = (text: string) => parseSplitValue(text, SplitType.ADJUSTMENT, 'USD');
  assert.equal(read('1,234.50'), 1234.5);
  assert.equal(read('12,5'), 12.5);
  assert.equal(read(''), 0);
  assert.equal(read('1,2345'), null);
});

test('a comma is always the decimal point in a percentage or a share', () => {
  assert.equal(parseSplitValue('33,333', SplitType.PERCENTAGE, 'USD'), 33.333);
  assert.equal(parseSplitValue('33.333', SplitType.PERCENTAGE, 'USD'), 33.333);
  assert.equal(parseSplitValue('1,5', SplitType.SHARE, 'JPY'), 1.5);
  assert.equal(parseSplitValue('', SplitType.SHARE, 'USD'), 0);
  assert.equal(parseSplitValue('1,2,3', SplitType.SHARE, 'USD'), null);
});

test('the table of amounts reads the same in the app, pasted', () => {
  AMOUNT_CASES.forEach((amountCase) =>
    CASE_LOCALES.forEach((locale, index) => {
      const { text, currency } = amountCase;
      const options = { currency, locale };
      const expected = expectedIn(amountCase, index);
      const field = sanitizeAmountInput(text, options);
      const message = `${currency} "${text}" in ${locale}`;
      assert.equal(parseAmountInput(field, options), expected ?? 0, message);
      assert.equal(isUnreadableAmount(field, options), null === expected, message);
    }),
  );
});

test('typing a decimal comma shows every key as typed, in every locale', () => {
  for (const locale of [...CASE_LOCALES, 'de-CH', 'en-ZA', 'pt-BR']) {
    for (const { text } of COMMA_DECIMALS) {
      const options = { currency: 'USD', locale };
      [...text].reduce((field, char) => {
        const next = sanitizeAmountInput(field + char, options);
        assert.equal(next, field + char, locale);
        assert.equal(parseAmountInput(next, options), Number(next.replace(',', '.')), locale);
        return next;
      }, '');
    }
  }
});

test('a decimal comma, partial input and trailing zeroes survive editing', () => {
  assert.equal(parseAmountInput(sanitizeAmountInput('8,5')), 8.5);
  for (const value of ['', '-', '0.', '.5', '8.00', '1234.', '-1234.50']) {
    assert.equal(sanitizeAmountInput(value), value);
    assert.equal(groupAmountText(value).replaceAll(',', ''), value);
  }
});

test('typing key by key ends at the amount shown, in the locale of the phone', () => {
  const type = (text: string, locale: string, currency = 'EUR') => {
    const field = [...text].reduce(
      (current, char) => sanitizeAmountInput(current + char, { locale, currency }),
      '',
    );
    return [field, parseAmountInput(field, { locale, currency })];
  };
  assert.deepEqual(type('1,234,567', 'en-US'), ['1,234,567', 1234567]);
  assert.deepEqual(type('1.234,56', 'de-DE'), ['1.234,56', 1234.56]);
  // Could be thousands typed on a phone set to another language: refused, not cut to 1.23
  assert.deepEqual(type('1.234', 'en-US'), ['1.234', 0]);
  assert.deepEqual(type('1,234', 'de-DE'), ['1,234', 0]);
  assert.deepEqual(type('1,234', 'en-US', 'JPY'), ['1,234', 1234]);
});

test('a point the locale does not group with never types thousands', () => {
  const type = (text: string, locale: string, currency: string) => {
    const options = { locale, currency };
    const field = [...text].reduce(
      (current, char) => sanitizeAmountInput(current + char, options),
      '',
    );
    // Leaving the field rewrites its text, and shows it grouped: the amount stays
    const left = ungroupAmountText(field, options);
    assert.equal(parseAmountInput(left, options), parseAmountInput(field, options), field);
    return parseAmountInput(field, options);
  };
  for (const locale of ['fr-FR', 'fr-CH', 'pl-PL', 'en-ZA', 'pt-PT', 'sv-SE']) {
    assert.equal(type('12.50', locale, 'EUR'), 12.5, locale);
    // Unreadable, which shows as invalid and can't be saved
    assert.equal(type('12.500', locale, 'EUR'), 0, locale);
    assert.equal(type('12.500', locale, 'TND'), 12.5, locale);
    assert.equal(type('12.500', locale, 'JPY'), 12500, locale);
    assert.equal(type('12,500', locale, 'EUR'), 0, locale);
  }
  assert.equal(type('1,500', 'ar-KW', 'KWD'), 1.5);
  assert.equal(type('12.500', 'de-DE', 'EUR'), 12500);
});

test('the iPad keypad types the decimal point of the locale', () => {
  const options = { locale: 'de-DE', currency: 'EUR' };
  const field = (['1', '.', '2', '3'] as const).reduce(
    (text, key) => sanitizeAmountInput(applyAmountKey(text, key, options), options),
    '',
  );
  assert.equal(field, '1,23');
  assert.equal(parseAmountInput(field, options), 1.23);
  // On pasted thousands, a key adds to the number instead of breaking its groups
  assert.equal(applyAmountKey('1.234', '5', options), '12345');
});

/**
 * What the amount field holds after typing `keys` on the decimal pad (or a hardware keyboard) at
 * the end of the amount: each keystroke hands the field the old text plus the key, a backspace the
 * old text minus its last character, and the field keeps the sanitized result.
 */
const typed = (keys: AmountKey[], start = '') =>
  keys.reduce(
    (text, key) => sanitizeAmountInput('delete' === key ? text.slice(0, -1) : `${text}${key}`),
    start,
  );

/** The same keys pressed on the iPad keypad, through `applyAmountKey`. */
const pressed = (keys: AmountKey[], start = '') =>
  keys.reduce((text, key) => sanitizeAmountInput(applyAmountKey(text, key)), start);

const keysOf = (text: string) =>
  [...text].map((char) => ('<' === char ? 'delete' : char) as AmountKey);

test('the iPad keypad gives exactly the amount typing the same keys does', () => {
  const cases: [keys: string, text: string, cents: number][] = [
    ['60', '60', 6000],
    ['12.34', '12.34', 1234],
    // Could be 12,345: refused
    ['12.345', '12.345', 0],
    ['12.345<', '12.34', 1234],
    ['0.05', '0.05', 5],
    ['.5', '.5', 50],
    ['..5', '.5', 50],
    ['1.2.3', '1.23', 123],
    ['1000000', '1000000', 100000000],
    ['007', '007', 700],
    ['99.9<5', '99.5', 9950],
    ['99.9<<5', '995', 99500],
    ['5<', '', 0],
    ['<<<', '', 0],
    ['420.00', '420.00', 42000],
  ];
  for (const [keys, text, cents] of cases) {
    const keypad = pressed(keysOf(keys));
    assert.equal(keypad, typed(keysOf(keys)), keys);
    assert.equal(keypad, text, keys);
    assert.equal(toInteger(parseAmountInput(keypad)), cents, keys);
  }
});

test('the iPad keypad keeps a refund a refund', () => {
  const refund = toggleAmountSign('');
  assert.equal(pressed(keysOf('25.5'), refund), typed(keysOf('25.5'), refund));
  assert.equal(pressed(keysOf('25.5'), refund), '-25.5');
  assert.equal(toInteger(parseAmountInput(pressed(keysOf('25.5'), refund))), -2550);
  assert.equal(pressed(keysOf('<'), '-7'), '-');
  assert.equal(parseAmountInput(pressed(keysOf('<'), '-7')), 0);
});

test('every keypad key adds what its label says, or deletes the last character', () => {
  const digits = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
  for (const digit of digits) assert.equal(applyAmountKey('1', digit), `1${digit}`);
  assert.equal(applyAmountKey('1', '.'), '1.');
  assert.equal(applyAmountKey('12.5', 'delete'), '12.');
  assert.equal(applyAmountKey('', 'delete'), '');
});
