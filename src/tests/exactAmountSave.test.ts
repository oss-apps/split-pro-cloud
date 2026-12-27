/**
 * Pressing Save on the web's real form page, after choosing exact amounts before the amount. Nothing
 * is filled in that wasn't typed, a blank is 0, and it is saved only when the amounts add up. The
 * app's save is tested in mobile's exactAmountSave.test.ts.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';

import { SplitType } from '@prisma/client';
import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { AddOrEditExpensePage } from '~/components/AddExpense/AddExpensePage';
import { useAddExpenseStore } from '~/store/addStore';
import { api } from '~/utils/api';
import { createUser } from './helpers/multiPayerArbitraries';

const [me, friend] = [createUser(1), createUser(2)];
const state = () => useAddExpenseStore.getState();
const { actions } = state();

type Element = React.ReactElement<{
  children?: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}>;
const findButton = (node: React.ReactNode, text: string): Element | undefined =>
  React.Children.toArray(node)
    .filter((child): child is Element => React.isValidElement(child))
    .flatMap((child) =>
      text === child.props.children ? child : findButton(child.props.children, text) ?? [],
    )
    .at(0);

/** Presses Save as it is on the page now, and returns the amounts it sends, if it sends any. */
const pressSave = async () => {
  // Rendering without a browser shows the store's initial state, so make that the form as it is now
  Object.assign(useAddExpenseStore.getInitialState(), state());
  let save: Element | undefined;
  const Page = () => {
    save = findButton(
      AddOrEditExpensePage({ isStorageConfigured: false, enableSendingInvites: false }) as Element,
      'common.save',
    );
    return null;
  };
  const router = { push: () => Promise.resolve(true), query: {} };
  const App = api.withTRPC(() =>
    React.createElement(
      RouterContext.Provider,
      { value: router as never },
      React.createElement(Page),
    ),
  ) as React.FC;
  renderToStaticMarkup(React.createElement(App));
  assert.ok(save, 'the save button is there');
  assert.equal(save.props.disabled, false);

  const sent: string[] = [];
  const fetchMock = mock.method(globalThis, 'fetch', (_url: string, init?: RequestInit) => {
    sent.push(String(init?.body));
    return Promise.reject(new Error('Not sent in a test'));
  });
  save.props.onClick?.();
  await new Promise((resolve) => setTimeout(resolve, 20));
  fetchMock.mock.restore();
  const body =
    sent[0] &&
    (JSON.parse(sent[0]) as Record<
      string,
      { json: { participants: { userId: number; amount: number }[] } }
    >);
  return body ? body['0']!.json.participants.map((p) => [p.userId, p.amount]) : undefined;
};

const enter = (index: number, splitShare: number) =>
  actions.addOrUpdateParticipant({ ...state().participants[index]!, splitShare });

void describe('saving exact amounts on the web', () => {
  beforeEach(() => {
    actions.setCurrentUser(me);
    actions.resetState();
    actions.addOrUpdateParticipant(friend);
    actions.setDescription('Dinner');
    actions.setSplitType(SplitType.EXACT);
    actions.setAmount(100);
  });

  void it('opens the split instead while nothing was entered', async () => {
    assert.equal(await pressSave(), undefined);
    assert.equal(state().splitScreenOpen, true);
  });

  [0, 1].forEach(
    (index) =>
      void it(`saves the amount typed for person ${index} once it adds up, with the other blank`, async () => {
        enter(index, 60);
        assert.equal(await pressSave(), undefined);
        assert.equal(state().splitScreenOpen, true);

        enter(index, 100);
        assert.equal(state().participants[1 - index]!.splitShare, undefined);
        assert.deepEqual(
          await pressSave(),
          0 === index
            ? [
                [1, 0],
                [2, 0],
              ]
            : [
                [1, 100],
                [2, -100],
              ],
        );
      }),
  );
});
