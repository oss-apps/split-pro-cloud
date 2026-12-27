/** Quick Split's "Exact amounts": who is in the split follows the texts and the currency. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { allocate, toInputAmount } from '~/lib/tools/money';
import { isExactSplitEdited, isExpenseValid, readExactSplit } from '~/lib/tools/settleUp';

const people = ['ann', 'bob', 'cat'].map((id) => ({ id, name: id }));
const read = (inputs: Record<string, string>, currency: string) =>
  readExactSplit(people, inputs, currency, 'en-US');

void describe('exact amounts in Quick Split', () => {
  void it('counts someone again once another currency makes their amount readable', () => {
    const inputs = { ann: '1.500', bob: '500' };
    assert.deepEqual(read(inputs, 'USD'), {
      splitAmong: ['bob'],
      exact: [50_000],
      total: 50_000,
      isReadable: false,
    });
    const yen = read(inputs, 'JPY');
    assert.deepEqual(yen, {
      splitAmong: ['ann', 'bob'],
      exact: [1500, 500],
      total: 2000,
      isReadable: true,
    });
    const { splitAmong, exact, total: amount } = yen;
    assert.ok(isExpenseValid({ id: '1', title: '', paidBy: 'ann', splitAmong, exact, amount }));
  });

  void it('is unreadable once another currency makes an amount unclear', () => {
    assert.equal(read({ ann: '1.500', bob: '2' }, 'JPY').isReadable, true);
    assert.equal(read({ ann: '1.500', bob: '2' }, 'USD').isReadable, false);
  });

  void it('leaves out who has no amount', () => {
    assert.deepEqual(read({ ann: '', bob: '0', cat: '12,50', gone: '7' }, 'USD'), {
      splitAmong: ['cat'],
      exact: [1250],
      total: 1250,
      isReadable: true,
    });
  });

  void it('is only edited once an amount changes, also when a share is 0', () => {
    // 2 yen for 3 people: the last one's share is 0, so their field is empty
    const opened = Object.fromEntries(
      allocate(2, [1, 1, 1]).map((yen, i) => [people[i]!.id, toInputAmount(yen, 'JPY', 'en-US')]),
    );
    assert.deepEqual(opened, { ann: '1', bob: '1', cat: '' });
    assert.deepEqual(read(opened, 'JPY').splitAmong, ['ann', 'bob']);
    assert.equal(isExactSplitEdited(people, opened, opened), false);
    assert.equal(isExactSplitEdited(people, opened, { ann: '1', bob: '1' }), false);
    assert.equal(isExactSplitEdited(people, opened, { ...opened, gone: '5' }), false);
    assert.equal(isExactSplitEdited(people, opened, { ...opened, cat: '1' }), true);
    assert.equal(isExactSplitEdited(people, opened, { ...opened, bob: '' }), true);
  });
});
