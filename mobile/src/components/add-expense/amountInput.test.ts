import assert from 'node:assert/strict';
import { test } from 'node:test';

import { groupAmountInput, parseAmountInput, sanitizeAmountInput } from './amountInput';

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
