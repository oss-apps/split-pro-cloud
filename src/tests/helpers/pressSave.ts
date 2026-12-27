/** Pressing Save on the web's real form page, without a browser. */
import assert from 'node:assert/strict';
import { mock } from 'node:test';

import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { AddOrEditExpensePage } from '~/components/AddExpense/AddExpensePage';
import { useAddExpenseStore } from '~/store/addStore';
import { api } from '~/utils/api';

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
export const pressSave = async () => {
  // Rendering without a browser shows the store's initial state, so make that the form as it is now
  Object.assign(useAddExpenseStore.getInitialState(), useAddExpenseStore.getState());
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
