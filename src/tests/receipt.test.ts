import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, it } from 'node:test';

import { formatCents, parseReceiptTotal, splitReceipt } from '~/components/Site/receipt';

void describe('homepage receipt splitter', () => {
  void it('reads totals as whole cents', () => {
    assert.equal(parseReceiptTotal('100', 'USD'), 10000);
    assert.equal(parseReceiptTotal('100.5', 'USD'), 10050);
    assert.equal(parseReceiptTotal('99,99', 'USD'), 9999);
    assert.equal(parseReceiptTotal('999999.99', 'USD'), 99999999);
    assert.equal(parseReceiptTotal('1000000', 'USD'), null);
    assert.equal(parseReceiptTotal('1.234', 'USD'), null);
    assert.equal(parseReceiptTotal('-1', 'USD'), null);
    assert.equal(parseReceiptTotal('', 'USD'), null);
  });

  void it('reads a pasted total whole, and only in its currency', () => {
    ['USD 12,345.67', '$12,345.67', '12,345.67 USD', '12,345.67', '12.345,67'].forEach((text) =>
      assert.equal(parseReceiptTotal(text, 'USD'), 1234567, text),
    );
    assert.equal(parseReceiptTotal('$123,456.78', 'USD'), 12345678);
    // The amount has a limit, not its text
    assert.equal(parseReceiptTotal('USD 1,234,567.89', 'USD'), null);
    assert.equal(parseReceiptTotal('9'.repeat(50), 'USD'), null);
    ['EUR 100', '€100', '100 €'].forEach((text) => {
      assert.equal(parseReceiptTotal(text, 'USD'), null, text);
      assert.equal(parseReceiptTotal(text, 'EUR'), 10000, text);
    });
  });

  void it('has no amount field, on the web or in the app, that cuts off a pasted amount', () => {
    // `USD 12,345.67` cut to 9 characters is `USD 12,34`, a thousandth of it
    const files = ['src', 'mobile/src'].flatMap((folder) =>
      readdirSync(folder, { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.tsx'))
        .map((file) => `${folder}/${file}`),
    );
    const fields = files.flatMap((file) =>
      readFileSync(file, 'utf8')
        .split(/<(?=[A-Z][\w.]*[\s>]|input\s)/)
        // Up to the end of the element: `/>` on its own line, or on the only one
        .map((element) => element.split(/\/>/)[0]!)
        .filter((element) =>
          /inputMode="decimal"|keyboardType="(decimal|number)-pad"|type="number"|^AmountInput\s/.test(
            element,
          ),
        )
        .map((element) => ({ file, element })),
    );
    assert.ok(10 < fields.length, String(fields.length));
    fields.forEach(({ file, element }) => assert.doesNotMatch(element, /maxLength/, file));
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
