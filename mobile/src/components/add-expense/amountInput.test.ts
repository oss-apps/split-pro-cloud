import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SplitType } from '@prisma/client';

import { groupAmountText, ungroupAmountText } from '~/utils/amountInput';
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
  // A third decimal is dropped, not turned into thousands
  assert.deepEqual(type('1.234', 'en-US'), ['1.23', 1.23]);
  assert.deepEqual(type('1,234', 'de-DE'), ['1,23', 1.23]);
  assert.deepEqual(type('1,234', 'en-US', 'JPY'), ['1,234', 1234]);
});

test('the iPad keypad types the decimal point of the locale', () => {
  const options = { locale: 'de-DE', currency: 'EUR' };
  const field = (['1', '.', '2', '3', '4'] as const).reduce(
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
    ['12.345', '12.34', 1234],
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
