/**
 * The CSV of expenses with a friend: text a friend typed must not run as a formula when the file is
 * opened in a spreadsheet.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';

import { escapeCsvCell, toFriendCsvRow } from '~/utils/friendExport';

const toLine = (name: string, friendName = 'Bob') =>
  toFriendCsvRow(
    {
      paidBy: 2,
      name,
      category: 'food',
      amount: 1000,
      splitType: 'EQUAL',
      expenseDate: new Date(2026, 0, 2, 3, 4, 5),
      currency: 'USD',
      expenseParticipants: [
        { userId: 1, amount: -500 },
        { userId: 2, amount: 500 },
      ],
    },
    1,
    2,
    friendName,
  )
    .map(escapeCsvCell)
    .join(',');

void it('writes risky names as text', () => {
  ['=1+1', '+1', '-1', '@SUM(1)', '＝1+1'].forEach((name) =>
    assert.ok(toLine(name).startsWith(`Bob,'${name},`), name),
  );
  // Quoted too: a raw line break would start a new row with the formula in its first cell
  assert.ok(toLine('\r=1+1').startsWith(`Bob,"'\r=1+1",`));
  assert.ok(toLine('a\r=1+1').startsWith('Bob,"a\r=1+1",'));
  assert.ok(
    toLine('=HYPERLINK("https://example.test","Refund")').startsWith(
      `Bob,"'=HYPERLINK(""https://example.test"",""Refund"")",`,
    ),
  );
  assert.ok(toLine('Lunch', '=1+1').startsWith("'=1+1,Lunch,"));
});

void it('leaves ordinary text and amounts alone', () => {
  assert.equal(
    toLine('Lunch - day 2'),
    'Bob,Lunch - day 2,food,10.00,EQUAL,2026-01-02 03:04:05,USD,0,5.00,0',
  );
});
