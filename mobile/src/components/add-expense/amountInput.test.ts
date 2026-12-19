import assert from 'node:assert/strict';
import { test } from 'node:test';

import { toInteger } from '~/utils/numbers';

import {
  type AmountKey,
  applyAmountKey,
  groupAmountInput,
  parseAmountInput,
  sanitizeAmountInput,
  toggleAmountSign,
} from './amountInput';

test('pasting a grouped decimal preserves the amount, including a refund', () => {
  for (const text of ['1,234.56', '1.234,56', '1234,56']) {
    const cleaned = sanitizeAmountInput(text);
    assert.equal(parseAmountInput(cleaned), 1234.56);
    assert.equal(groupAmountInput(cleaned), '1,234.56');
  }
  assert.equal(sanitizeAmountInput('-12,345,678.90'), '-12345678.90');
  assert.equal(groupAmountInput('-12345678.90'), '-12,345,678.90');
});

test('a decimal comma, partial input and trailing zeroes survive editing', () => {
  assert.equal(sanitizeAmountInput('8,5'), '8.5');
  for (const value of ['', '-', '0.', '.5', '8.00', '1234.', '-1234.50']) {
    assert.equal(groupAmountInput(value).replaceAll(',', ''), value);
  }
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
