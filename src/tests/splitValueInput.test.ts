/**
 * The web's split fields: in an expense, and for a group's default split. They were number inputs,
 * where Chromium drops a comma: `1,5` shares became 15.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { beforeEach, describe, it } from 'node:test';

import { type Group, SplitType } from '@prisma/client';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { SplitValueInput } from '~/components/AddExpense/SplitValueInput';
import { getUnreadableSplit, useAddExpenseStore } from '~/store/addStore';
import { leaveSplitText } from '~/store/splitInput';
import {
  type DefaultSplitType,
  getDefaultSplitError,
  getEditorRemainingPercentage,
  getEditorSplit,
  getEditorValues,
  isShareValue,
} from '~/utils/defaultSplit';
import { parseSplitValue } from '~/utils/splitValue';

import { createUser } from './helpers/multiPayerArbitraries';
import { pressSave } from './helpers/pressSave';

const [me, friend] = [createUser(1), createUser(2)];
const state = () => useAddExpenseStore.getState();
const { actions } = state();

type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

/** The field of person `index` as it is on the page now. */
const field = (index: number) => {
  Object.assign(useAddExpenseStore.getInitialState(), state());
  let props: InputProps | undefined;
  const Field = () => {
    const input = SplitValueInput({ participant: state().participants[index]! });
    props = (input as React.ReactElement<InputProps>).props;
    return null;
  };
  renderToStaticMarkup(React.createElement(Field));
  return props!;
};
const type = (index: number, text: string) =>
  field(index).onChange!({ target: { value: text } } as React.ChangeEvent<HTMLInputElement>);

void describe('split fields of an expense of 2,000', () => {
  beforeEach(() => {
    actions.setPreferredCurrency('USD');
    actions.setCurrentUser(me);
    actions.resetState();
    actions.addOrUpdateParticipant(friend);
    actions.setDescription('Dinner');
    actions.setAmount(2000);
  });

  const cases: [splitType: SplitType, mine: string, theirs: string | undefined, owes: number][] = [
    [SplitType.SHARE, '1,5', '1', 800],
    [SplitType.SHARE, '1.5', '1', 800],
    [SplitType.ADJUSTMENT, '12,50', undefined, 993.75],
    [SplitType.ADJUSTMENT, '-12,50', undefined, 1006.25],
    [SplitType.PERCENTAGE, '33,5', '66,5', 1330],
    [SplitType.EXACT, '1.234,50', '765,5', 765.5],
  ];
  cases.forEach(
    ([splitType, mine, theirs, owes]) =>
      void it(`${splitType}: ${mine} and ${theirs ?? 'nothing'} make the friend owe ${owes}`, async () => {
        actions.setSplitType(splitType);
        type(0, mine);
        if (undefined !== theirs) {
          type(1, theirs);
        }
        assert.deepEqual(await pressSave(), [
          [1, owes],
          [2, -owes],
        ]);
      }),
  );

  // Each counts as 0, which can still be a complete split
  const refused: [splitType: SplitType, text: string][] = [
    [SplitType.SHARE, '1.2.3'],
    [SplitType.SHARE, '-1'],
    [SplitType.ADJUSTMENT, '1.2.3'],
    [SplitType.ADJUSTMENT, '€5'],
    [SplitType.ADJUSTMENT, '-'],
    [SplitType.PERCENTAGE, '50%%'],
    [SplitType.EXACT, 'abc'],
    // More digits than a number can hold
    ...[SplitType.SHARE, SplitType.PERCENTAGE, SplitType.EXACT, SplitType.ADJUSTMENT].map(
      (splitType): [SplitType, string] => [splitType, '9'.repeat(400)],
    ),
  ];
  refused.forEach(
    ([splitType, text]) =>
      void it(`${splitType}: "${text.slice(0, 20)}" is red and can't be saved until it is fixed`, async () => {
        actions.setSplitType(splitType);
        const [fixed, other] = {
          [SplitType.EXACT as string]: ['1500', '500'],
          [SplitType.PERCENTAGE as string]: ['75', '25'],
        }[splitType] ?? ['3', '1'];
        type(1, other!);
        type(0, text);
        // Closed with Escape, then opened again
        actions.setSplitScreenOpen(false);
        assert.equal(field(0).value, text);
        assert.equal(field(0)['aria-invalid'], true);
        assert.match(field(0).className!, /border-destructive/);
        assert.equal(field(1)['aria-invalid'], false);
        assert.doesNotMatch(field(1).className!, /border-destructive/);

        assert.equal(await pressSave(), undefined);
        assert.equal(state().splitScreenOpen, true);

        type(0, fixed!);
        assert.deepEqual(getUnreadableSplit(state()), {});
        assert.equal(field(0)['aria-invalid'], false);
        assert.ok(await pressSave());
      }),
  );

  void it('reads whole numbers and either side of the separator', () => {
    const read = (text: string) => parseSplitValue(text, SplitType.SHARE);
    assert.deepEqual(
      ['12', '12.', '12,', '1,5', '.5', ',5', '١٫٥', ''].map(read),
      [12, 12, 12, 1.5, 0.5, 0.5, 1.5, 0],
    );
    ['.', ',', '1,,5', '1.5.', '1 5'].forEach((text) => assert.equal(read(text), null, text));
  });

  void it('refuses a very long paste without hanging', () => {
    const start = performance.now();
    assert.equal(parseSplitValue(`${'1'.repeat(200_000)}x`, SplitType.SHARE), null);
    // Took 15 seconds when the pattern could split the digits anywhere
    assert.ok(1000 > performance.now() - start);
  });

  void it('is a text field with the decimal keyboard', () => {
    actions.setSplitType(SplitType.SHARE);
    assert.equal(field(0).type, 'text');
    assert.equal(field(0).inputMode, 'decimal');
  });

  void it('shows how money was read once it is left, and saves the same', () => {
    assert.equal(leaveSplitText('1,500', SplitType.EXACT, 'USD'), '1500');
    assert.equal(leaveSplitText('12.345', SplitType.ADJUSTMENT, 'KWD'), '12.35');
    assert.equal(leaveSplitText('1.2.3', SplitType.ADJUSTMENT, 'USD'), '1.2.3');
    assert.equal(leaveSplitText('', SplitType.EXACT, 'USD'), '');
    assert.equal(leaveSplitText('33,333', SplitType.PERCENTAGE, 'USD'), '33,333');
    for (let thousandths = -3_000; 3_000 > thousandths; thousandths += 1) {
      const text = (thousandths / 1000).toFixed(3);
      const read = (value: string) => parseSplitValue(value, SplitType.ADJUSTMENT, 'KWD');
      assert.equal(read(leaveSplitText(text, SplitType.ADJUSTMENT, 'KWD')), read(text), text);
    }
  });
});

void describe("a group's default split", () => {
  const ids = [me.id, friend.id];
  const enter = (splitType: DefaultSplitType, mine: string, theirs: string) =>
    getEditorSplit(splitType, { [me.id]: mine, [friend.id]: theirs }, ids);

  void it('reads a comma as the decimal point, through to a new expense in the group', async () => {
    const split = enter(SplitType.SHARE, '1,5', '1');
    assert.deepEqual(split, { splitType: SplitType.SHARE, shares: { 1: 1.5, 2: 1 } });
    assert.equal(getDefaultSplitError(split, ids), undefined);

    actions.setCurrentUser(me);
    actions.resetState();
    const group = {
      id: 1,
      defaultCurrency: 'USD',
      defaultSplitType: split.splitType,
      defaultSplitShares: split.shares,
    } as unknown as Group;
    actions.selectGroup(group, [me, friend]);
    actions.setDescription('Dinner');
    actions.setAmount(2000);
    assert.deepEqual(await pressSave(), [
      [1, 800],
      [2, -800],
    ]);

    const percentages = enter(SplitType.PERCENTAGE, '33,5', '66.5');
    assert.deepEqual(percentages.shares, { 1: 33.5, 2: 66.5 });
    assert.equal(getDefaultSplitError(percentages, ids), undefined);
  });

  void it("can't be saved with a value that can't be read, or has too many decimals", () => {
    const range = 'Use a value from 0 to 1,000,000.';
    ['1.2.3', 'abc', '-1', '1,2,3', '.'].forEach((text) => {
      const split = enter(SplitType.SHARE, text, '1');
      assert.equal(getDefaultSplitError(split, ids), range, text);
      assert.deepEqual(
        ids.map((id) => isShareValue(split.shares[id]!)),
        [false, true],
        text,
      );
    });
    const decimals = enter(SplitType.PERCENTAGE, '33,333', '66,67');
    assert.equal(getDefaultSplitError(decimals, ids), 'Use at most 2 decimals.');
    assert.deepEqual(
      ids.map((id) => isShareValue(decimals.shares[id]!)),
      [false, true],
    );
  });

  void it('counts an empty or unreadable percentage as 0 in what is left', () => {
    assert.equal(getEditorRemainingPercentage(enter(SplitType.PERCENTAGE, '1.2.3', '40')), 60);
    assert.equal(getEditorRemainingPercentage(enter(SplitType.PERCENTAGE, '', '40')), 60);
    const tooLong = enter(SplitType.PERCENTAGE, '9'.repeat(400), '40');
    assert.equal(getEditorRemainingPercentage(tooLong), 60);
    assert.equal(getDefaultSplitError(tooLong, ids), 'Use a value from 0 to 1,000,000.');
  });

  void it('saves the same split when nothing was changed', () => {
    const split = { splitType: SplitType.PERCENTAGE, shares: { 1: 33.34, 2: 66.66 } } as const;
    const values = getEditorValues(split, ids)[SplitType.PERCENTAGE];
    assert.deepEqual(getEditorSplit(SplitType.PERCENTAGE, values, ids), split);
  });
});

void it('has no number input on the web, which would drop a comma', () => {
  readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.tsx'))
    .forEach((file) =>
      assert.doesNotMatch(readFileSync(`src/${file}`, 'utf8'), /type=(\{')?"?number/, file),
    );
});
