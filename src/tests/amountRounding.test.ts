import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { SplitType } from '@prisma/client';

import { readExactSplit } from '~/lib/tools/settleUp';
import { enterAmount, isUnreadableAmount, leaveAmountText } from '~/utils/amountInput';
import { readSettleUpAmount } from '~/utils/settleUp';
import { parseSplitValue } from '~/utils/splitValue';

const KWD = { currency: 'KWD', locale: 'en-US' };
const USD = { currency: 'USD', locale: 'en-US' };

/** The same text in each field that takes an amount. */
const readEverywhere = (text: string, currency: string) => {
  const options = { currency, locale: 'en-US' };
  return {
    amount: enterAmount(text, options).amount,
    settleUp: readSettleUpAmount(text, options).value,
    exact: parseSplitValue(text, SplitType.EXACT, currency, 'en-US'),
    adjustment: parseSplitValue(text, SplitType.ADJUSTMENT, currency, 'en-US'),
  };
};
const everywhere = (value: number) => ({
  amount: value,
  settleUp: value,
  exact: value,
  adjustment: value,
});

// Hundredths are stored for every currency, so a third decimal can't be kept, not even in KWD
void describe('decimals that are not stored', () => {
  const cases: [text: string, currency: string, saved: number][] = [
    ['0.015', 'KWD', 0.02],
    ['0.014', 'KWD', 0.01],
    ['0.0155', 'KWD', 0.02],
    ['1.005', 'KWD', 1.01],
    ['0.01', 'KWD', 0.01],
    ['1.5', 'KWD', 1.5],
    // Kept, though there are no such yen: half of 101 is stored as 50.50
    ['100', 'JPY', 100],
    ['50.5', 'JPY', 50.5],
    ['12.34', 'USD', 12.34],
    ['0.01', 'USD', 0.01],
    ['1.0050', 'USD', 1.01],
    ['1.0049', 'USD', 1],
  ];
  cases.forEach(
    ([text, currency, saved]) =>
      void it(`${currency} ${text} is ${saved} in every field`, () =>
        assert.deepEqual(readEverywhere(text, currency), everywhere(saved))),
  );

  void it('are rounded half up as written, for every thousandth up to 30', () => {
    for (let thousandths = 0; 30_000 >= thousandths; thousandths += 1) {
      const text = `${Math.floor(thousandths / 1000)}.${String(thousandths % 1000).padStart(3, '0')}`;
      const saved = Math.floor((thousandths + 5) / 10) / 100;
      assert.deepEqual(readEverywhere(text, 'KWD'), everywhere(saved), text);
    }
  });

  void it('leave an amount with too many digits too large to save', () => {
    const text = '9'.repeat(400);
    assert.equal(readSettleUpAmount(text, USD).isInvalid, true);
    assert.equal(enterAmount(text, USD).amount, Infinity);
  });
});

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
