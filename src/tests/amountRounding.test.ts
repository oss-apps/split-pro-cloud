import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { readExactSplit } from '~/lib/tools/settleUp';
import { enterAmount, isUnreadableAmount, leaveAmountText } from '~/utils/amountInput';

const KWD = { currency: 'KWD', locale: 'en-US' };
const USD = { currency: 'USD', locale: 'en-US' };

void describe('a refund', () => {
  void it('is rounded to the same cents as the expense, before and after leaving the field', () => {
    for (let thousandths = 0; 3_000 > thousandths; thousandths += 1) {
      const text = (thousandths / 1000).toFixed(3);
      const { amount } = enterAmount(text, KWD);
      const refund = enterAmount(`-${text}`, KWD).amount;
      assert.equal(refund, 0 === amount ? 0 : -amount, text);
      assert.equal(enterAmount(leaveAmountText(`-${text}`, KWD), KWD).amount, refund, text);
    }
    assert.equal(enterAmount('0.125', KWD).amount, 0.13);
    assert.equal(enterAmount('-0.125', KWD).amount, -0.13);
    assert.equal(enterAmount('12.345', KWD).amount, 12.35);
    assert.equal(enterAmount('-12.345', KWD).amount, -12.35);
  });

  void it('is never -0', () => {
    ['-', '-0', '-0.001', ''].forEach((text) =>
      assert.ok(Object.is(enterAmount(text, KWD).amount, 0), text),
    );
  });
});

void describe('a separator without digits', () => {
  void it('is unreadable, but nothing or only a sign is not', () => {
    ['.', ',', '-.', '٫', '$.'].forEach((text) =>
      assert.equal(isUnreadableAmount(text, USD), true, text),
    );
    ['', ' ', '-', '−', '0', '.5', '5.'].forEach((text) =>
      assert.equal(isUnreadableAmount(text, USD), false, text),
    );
  });

  void it("doesn't count as 0 in Quick Split's exact amounts", () => {
    const people = [
      { id: 'a', name: 'Ann' },
      { id: 'b', name: 'Bob' },
    ];
    assert.equal(readExactSplit(people, { a: '10', b: '.' }, 'USD', 'en-US').isReadable, false);
    assert.equal(readExactSplit(people, { a: '10', b: '' }, 'USD', 'en-US').isReadable, true);
  });
});
