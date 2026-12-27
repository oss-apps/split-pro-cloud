import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SplitType } from '@prisma/client';

import {
  AMOUNT_CASES,
  CASE_LOCALES,
  FULL_AMOUNTS,
  TYPED_CURRENCIES,
  TYPED_LOCALES,
  expectedIn,
} from '~/tests/fixtures/amountCases';
import {
  type AmountInputOptions,
  enterAmount,
  groupAmountText,
  isUnreadableAmount,
} from '~/utils/amountInput';
import { toInteger } from '~/utils/numbers';

import { type AmountKey, applyAmountKey, isRefundText, toggleAmountSign } from './amountInput';
import { parseSplitValue } from './splitStatus';

const EMPTY = { amountStr: '', amount: 0 };
/** For amounts written with a point, whatever locale the tests run in. */
const EN: AmountInputOptions = { locale: 'en-US' };

/** Types a text key by key: each key hands the field what it holds plus the key. */
const typeText = (text: string, options?: AmountInputOptions) =>
  [...text].reduce((field, key) => enterAmount(field.amountStr + key, options), EMPTY);

test('the table of amounts reads the same in the app, typed or pasted', () => {
  AMOUNT_CASES.forEach((amountCase) =>
    CASE_LOCALES.forEach((locale, index) => {
      const { text, currency } = amountCase;
      const options = { currency, locale };
      const expected = expectedIn(amountCase, index);
      const message = `${currency} "${text}" in ${locale}`;
      const field = { amountStr: text, amount: expected ?? 0 };
      assert.deepEqual(typeText(text, options), field, message);
      assert.deepEqual(enterAmount(text, options), field, message);
      assert.equal(isUnreadableAmount(text, options), null === expected, message);
    }),
  );
});

test('full amounts typed key by key keep their size, in every locale and currency', () => {
  for (const locale of TYPED_LOCALES) {
    for (const currency of TYPED_CURRENCIES) {
      for (const [text, amount] of FULL_AMOUNTS) {
        const typed = typeText(text, { locale, currency });
        assert.deepEqual(typed, { amountStr: text, amount }, `${currency} "${text}" in ${locale}`);
      }
    }
  }
});

test('a split adjustment pasted with thousands keeps its size', () => {
  const read = (text: string) => parseSplitValue(text, SplitType.ADJUSTMENT, 'USD', 'en-US');
  assert.equal(read('1,234.50'), 1234.5);
  assert.equal(read('12,5'), 12.5);
  assert.equal(read(''), 0);
  assert.equal(read('1,2345'), null);
});

test('a comma is always the decimal point in a percentage or a share', () => {
  assert.equal(parseSplitValue('33,333', SplitType.PERCENTAGE, 'USD'), 33.333);
  assert.equal(parseSplitValue('33.333', SplitType.PERCENTAGE, 'USD'), 33.333);
  assert.equal(parseSplitValue('1,5', SplitType.SHARE, 'JPY'), 1.5);
  assert.equal(parseSplitValue('33٫333', SplitType.PERCENTAGE, 'USD'), 33.333);
  assert.equal(parseSplitValue('١٫٥', SplitType.SHARE, 'KWD'), 1.5);
  assert.equal(parseSplitValue('', SplitType.SHARE, 'USD'), 0);
  assert.equal(parseSplitValue('1,2,3', SplitType.SHARE, 'USD'), null);
});

test('shows the amount grouped, keeping its decimals as typed', () => {
  assert.equal(groupAmountText('-12345678.90', EN), '-12,345,678.90');
  for (const value of ['', '-', '0.', '.5', '8.00', '1234.', '-1234.50']) {
    assert.equal(groupAmountText(value, EN).replaceAll(',', ''), value);
  }
});

test('the iPad keypad types the decimal point of the locale', () => {
  const options = { locale: 'de-DE', currency: 'EUR' };
  const field = (['1', '.', '2', '3'] as const).reduce(
    ({ amountStr }, key) => enterAmount(applyAmountKey(amountStr, key, options), options),
    EMPTY,
  );
  assert.deepEqual(field, { amountStr: '1,23', amount: 1.23 });
  // On pasted thousands, a key adds to the number instead of breaking its groups
  assert.equal(applyAmountKey('1.234', '5', options), '12345');
});

/**
 * What the amount field holds after typing `keys` on the decimal pad (or a hardware keyboard) at
 * the end of the amount: each keystroke hands the field the old text plus the key, a backspace the
 * old text minus its last character, and the field keeps it.
 */
const typed = (keys: AmountKey[], start = '') =>
  keys.reduce(
    (text, key) =>
      enterAmount('delete' === key ? text.slice(0, -1) : `${text}${key}`, EN).amountStr,
    start,
  );

/** The same keys pressed on the iPad keypad, through `applyAmountKey`. */
const pressed = (keys: AmountKey[], start = '') =>
  keys.reduce((text, key) => enterAmount(applyAmountKey(text, key, EN), EN).amountStr, start);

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
    // Refused until the second point is deleted
    ['1.2.3', '1.2.3', 0],
    ['1.2.<3', '1.23', 123],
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
    assert.equal(toInteger(enterAmount(keypad, EN).amount), cents, keys);
  }
});

test('the iPad keypad keeps a refund a refund', () => {
  const refund = toggleAmountSign('');
  assert.equal(pressed(keysOf('25.5'), refund), typed(keysOf('25.5'), refund));
  assert.equal(pressed(keysOf('25.5'), refund), '-25.5');
  assert.equal(toInteger(enterAmount(pressed(keysOf('25.5'), refund), EN).amount), -2550);
  assert.equal(pressed(keysOf('<'), '-7'), '-');
  assert.equal(enterAmount(pressed(keysOf('<'), '-7'), EN).amount, 0);
  // Typed on a keyboard with a real minus sign
  assert.ok(isRefundText('−7'));
  assert.equal(toggleAmountSign('−7'), '7');
});

test('three decimals can be typed on the keypad in every locale', () => {
  for (const locale of [...TYPED_LOCALES, 'fr-CH', 'fa-IR', 'en-ZA']) {
    for (const currency of ['KWD', 'TND', 'IQD']) {
      const options = { locale, currency };
      const text = keysOf('1.500').reduce((t, key) => applyAmountKey(t, key, options), '');
      assert.equal(enterAmount(text, options).amount, 1.5, `${text} ${currency} in ${locale}`);
    }
  }
});

test('an amount in another currency is refused, and a refund is rounded like the expense', () => {
  const usd = { currency: 'USD', locale: 'en-US' };
  for (const text of ['EUR 100', '€100', '100 €', '-€100', '.', ',']) {
    assert.deepEqual(enterAmount(text, usd), { amountStr: text, amount: 0 }, text);
    assert.equal(isUnreadableAmount(text, usd), true, text);
    assert.equal(parseSplitValue(text, SplitType.EXACT, 'USD', 'en-US'), null, text);
  }
  assert.equal(enterAmount('$100', usd).amount, 100);
  const kwd = { currency: 'KWD', locale: 'en-US' };
  assert.equal(enterAmount('12.345', kwd).amount, 12.35);
  assert.equal(enterAmount(toggleAmountSign('12.345', kwd), kwd).amount, -12.35);
});

test('the refund toggle flips a pasted amount without changing its size', () => {
  const cases: [text: string, currency: string, value: number][] = [
    ['$-12', 'USD', -12],
    ['-$12', 'USD', -12],
    ['$-1,234.56', 'USD', -1234.56],
    ['$12', 'USD', 12],
    ['\u200e-12.50', 'USD', -12.5],
    ['kr.500', 'DKK', 500],
    ['1,234', 'USD', 1234],
  ];
  for (const [text, currency, value] of cases) {
    const options = { currency, locale: 'en-US' };
    assert.equal(isRefundText(text, options), 0 > value, text);
    const once = toggleAmountSign(text, options);
    assert.equal(isRefundText(once, options), 0 < value, text);
    assert.equal(enterAmount(once, options).amount, -value, text);
    assert.equal(enterAmount(toggleAmountSign(once, options), options).amount, value, text);
  }
  assert.equal(toggleAmountSign('-'), '');
});

test('the keypad edits what it typed like a keyboard, in every locale and currency', () => {
  for (const locale of TYPED_LOCALES) {
    for (const currency of TYPED_CURRENCIES) {
      const options = { locale, currency };
      for (const keys of ['1.234<', '1.234<<5', '12.345<<<<', '-1.234<', '1234.567<']) {
        const start = keys.startsWith('-') ? '-' : '';
        const decimal = applyAmountKey('', '.', options);
        const list = keysOf(keys.replace('-', ''));
        const keypad = list.reduce((text, key) => applyAmountKey(text, key, options), start);
        const keyboard = list.reduce(
          (text, key) =>
            'delete' === key ? text.slice(0, -1) : text + ('.' === key ? decimal : key),
          start,
        );
        assert.equal(keypad, keyboard, `${keys} ${currency} in ${locale}`);
      }
    }
  }
});

test('every keypad key adds what its label says, or deletes the last character', () => {
  const digits = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
  for (const digit of digits) assert.equal(applyAmountKey('1', digit, EN), `1${digit}`);
  assert.equal(applyAmountKey('1', '.', EN), '1.');
  assert.equal(applyAmountKey('12.5', 'delete', EN), '12.');
  assert.equal(applyAmountKey('', 'delete'), '');
});
