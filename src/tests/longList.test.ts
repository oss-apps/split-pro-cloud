import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { Batch } from '~/components/ui/long-list';

void it('draws every row once, in order, with its place in the whole list', () => {
  // Month headers read the row before, and ads go by the row's index: both span batches
  const items = Array.from({ length: 250 }, (_, i) => i);
  const row = (item: number, index: number, all: number[]) =>
    `${index}:${all[index - 1] ?? 'none'}>${item} `;
  const markup = [0, 1, 2].map((batch) => {
    const props = { items, batch, children: row };
    return renderToStaticMarkup(createElement(Batch<number>, props));
  });

  assert.equal(
    markup.join('').replaceAll('&gt;', '>'),
    items.map((i) => `${i}:${i ? i - 1 : 'none'}>${i} `).join(''),
  );
});
