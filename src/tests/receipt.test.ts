import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { formatCents, parseReceiptTotal, splitReceipt } from '~/components/Site/receipt';

void describe('homepage receipt splitter', () => {
  void it('reads totals as whole cents', () => {
    assert.equal(parseReceiptTotal('100'), 10000);
    assert.equal(parseReceiptTotal('100.5'), 10050);
    assert.equal(parseReceiptTotal('99,99'), 9999);
    assert.equal(parseReceiptTotal('999999.99'), 99999999);
    assert.equal(parseReceiptTotal('1000000'), null);
    assert.equal(parseReceiptTotal('1.234'), null);
    assert.equal(parseReceiptTotal('-1'), null);
    assert.equal(parseReceiptTotal(''), null);
  });

  void it('splits $100 three ways with one extra cent', () => {
    // Mia, the last of the three, pays the extra cent, as in the dinner example
    assert.deepEqual(splitReceipt(10000, 3).map(formatCents), ['33.33', '33.33', '33.34']);
    assert.deepEqual(splitReceipt(7, 5), [1, 1, 1, 2, 2]);
  });

  void it('always adds up to the total, within a cent of each other', () => {
    for (const cents of [0, 1, 2, 7, 999, 10000, 12345, 99999999]) {
      for (const people of [2, 3, 4, 5]) {
        const shares = splitReceipt(cents, people);
        assert.equal(shares.length, people);
        assert.equal(
          shares.reduce((total, share) => total + share, 0),
          cents,
        );
        assert.ok(Math.max(...shares) - Math.min(...shares) <= 1);
      }
    }
  });
});
