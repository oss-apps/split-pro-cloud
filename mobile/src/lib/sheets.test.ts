import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { SHEET_ROUTES, isOverSheet, isSheetOpen } from './sheets';

/** The open screens of a stack, bottom to top, each keyed by its name. */
const stack = (...names: string[]) => names.map((name) => ({ key: name, name }));

describe('SHEET_ROUTES', () => {
  it('lists exactly the screens the layout presents as sheets', () => {
    const layout = readFileSync(new URL('../app/(app)/_layout.tsx', import.meta.url), 'utf8');
    const screens = layout.split('<Stack.Screen').slice(1);
    const sheets = screens
      .filter((screen) => /presentation:/.test(screen))
      .map((screen) => /name="([^"]+)"/.exec(screen)?.[1]);

    assert.deepEqual(sheets.toSorted(), [...SHEET_ROUTES].toSorted());
  });
});

describe('isOverSheet', () => {
  it('is true for a screen a link or notification opened over a sheet', () => {
    const routes = stack('(tabs)', 'feedback', 'groups/[groupId]');
    assert.equal(isOverSheet(routes, 'groups/[groupId]'), true);
  });

  it('stays true for screens opened from there', () => {
    const routes = stack('(tabs)', 'add', 'groups/[groupId]', 'expenses/[expenseId]');
    assert.equal(isOverSheet(routes, 'expenses/[expenseId]'), true);
  });

  it('is false for the sheet itself, and for a sheet over a sheet: they have Cancel', () => {
    const routes = stack('(tabs)', 'feedback', 'add');
    assert.equal(isOverSheet(routes, 'feedback'), false);
    assert.equal(isOverSheet(routes, 'add'), false);
  });

  it('is false for the screens under a sheet, and without one', () => {
    assert.equal(
      isOverSheet(stack('(tabs)', 'groups/[groupId]', 'add'), 'groups/[groupId]'),
      false,
    );
    assert.equal(isOverSheet(stack('(tabs)', 'groups/[groupId]'), 'groups/[groupId]'), false);
  });

  it('is false for a screen that is no longer open', () => {
    assert.equal(isOverSheet(stack('(tabs)', 'feedback'), 'groups/[groupId]'), false);
  });
});

describe('isSheetOpen', () => {
  /** The root's state: the signed-in stack is a few navigators down. */
  const root = (...names: string[]) => ({
    routes: [
      {
        key: 'root',
        name: '__root',
        state: { routes: [{ key: 'app', name: '(app)', state: { routes: stack(...names) } }] },
      },
    ],
  });

  it('finds a sheet, also under another screen', () => {
    assert.equal(isSheetOpen(root('(tabs)', 'add')), true);
    assert.equal(isSheetOpen(root('(tabs)', 'add', 'groups/[groupId]')), true);
  });

  it('is false without one, and before the first render', () => {
    assert.equal(isSheetOpen(root('(tabs)', 'groups/[groupId]')), false);
    assert.equal(isSheetOpen(undefined), false);
  });
});
