/**
 * What each tab's right pane shows (two panes): picking in the list replaces it, opening from the
 * pane goes over it, Back returns to what was under it, and a form with unsaved changes can ask
 * before it goes away.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import {
  type PaneEntry,
  entryOfRoute,
  homeTabOf,
  hrefOf,
  paneActions,
  setPaneGuard,
  usePaneStore,
} from './paneStore';

const finn: PaneEntry = { kind: 'friend', friendId: 2 };
const lisbon: PaneEntry = { kind: 'group', groupId: 1 };
const apartment: PaneEntry = { kind: 'expense', expenseId: 'apartment' };
const add: PaneEntry = { kind: 'add', params: { groupId: '1' } };

const stack = (tab: 'balances' | 'groups' | 'activity') => usePaneStore.getState().stacks[tab];

beforeEach(() => {
  usePaneStore.setState({ stacks: { balances: [], groups: [], activity: [] }, tab: 'balances' });
});

describe('paneActions', () => {
  it('replaces what the pane shows when picking in the list', () => {
    paneActions.select('groups', lisbon);
    paneActions.push('groups', apartment);
    paneActions.select('groups', { kind: 'group', groupId: 2 });
    assert.deepEqual(stack('groups'), [{ kind: 'group', groupId: 2 }]);
  });

  it('opens over what the pane shows from the pane, and Back returns to it', () => {
    paneActions.select('groups', lisbon);
    paneActions.push('groups', apartment);
    assert.deepEqual(stack('groups'), [lisbon, apartment]);
    paneActions.pop('groups');
    assert.deepEqual(stack('groups'), [lisbon]);
  });

  it("doesn't open the same thing twice over itself", () => {
    paneActions.select('balances', finn);
    paneActions.push('balances', finn);
    assert.deepEqual(stack('balances'), [finn]);
  });

  it('keeps each tab its own pane', () => {
    paneActions.select('balances', finn);
    paneActions.select('activity', apartment);
    assert.deepEqual(stack('balances'), [finn]);
    assert.deepEqual(stack('activity'), [apartment]);
    assert.deepEqual(stack('groups'), []);
  });

  it('asks before an entry with a guard goes away, and goes on only if the user agrees', () => {
    paneActions.select('groups', lisbon);
    paneActions.push('groups', add);
    let asked = 0;
    let proceed: () => void = () => undefined;
    setPaneGuard('groups', (go) => {
      asked += 1;
      proceed = go;
    });

    paneActions.pop('groups');
    assert.equal(asked, 1);
    assert.deepEqual(stack('groups'), [lisbon, add]);

    proceed();
    assert.deepEqual(stack('groups'), [lisbon]);
    // The guard went with its form.
    paneActions.pop('groups');
    assert.equal(asked, 1);
    assert.deepEqual(stack('groups'), []);
  });

  it('stops asking once its form removes the guard (after saving)', () => {
    paneActions.select('balances', add);
    const remove = setPaneGuard('balances', () => assert.fail('asked after saving'));
    remove();
    paneActions.pop('balances');
    assert.deepEqual(stack('balances'), []);
  });

  it('closes what was deleted, and what was opened over it, in every pane', () => {
    paneActions.select('groups', lisbon);
    paneActions.push('groups', apartment);
    paneActions.select('balances', finn);
    paneActions.forget((entry) => 'group' === entry.kind && 1 === entry.groupId);
    assert.deepEqual(stack('groups'), []);
    assert.deepEqual(stack('balances'), [finn]);
  });
});

describe('routes and entries', () => {
  it('maps the phone routes to what a pane shows and back', () => {
    const routes = [
      { name: 'balances/[friendId]', params: { friendId: '2' } },
      { name: 'groups/[groupId]', params: { groupId: '1' } },
      { name: 'expenses/[expenseId]', params: { expenseId: 'apartment', groupId: '1' } },
    ];
    assert.deepEqual(routes.map(entryOfRoute), [
      finn,
      lisbon,
      { kind: 'expense', expenseId: 'apartment' },
    ]);
    assert.deepEqual(hrefOf(finn), {
      pathname: '/balances/[friendId]',
      params: { friendId: '2' },
    });
  });

  it("keeps the add form's targets, as a quick action passes them", () => {
    assert.deepEqual(
      entryOfRoute({ name: 'add', params: { shortcut: '1', friendId: '2', screen: 'x' } }),
      { kind: 'add', params: { shortcut: '1', friendId: '2' } },
    );
  });

  it("leaves screens that can't go in a pane, and bad ids", () => {
    assert.equal(entryOfRoute({ name: 'settle-up', params: { friendId: '2' } }), undefined);
    assert.equal(entryOfRoute({ name: 'groups/[groupId]', params: { groupId: 'abc' } }), undefined);
  });

  it('opens each kind in the tab whose list has it', () => {
    assert.equal(homeTabOf(finn), 'balances');
    assert.equal(homeTabOf(lisbon), 'groups');
    assert.equal(homeTabOf(apartment), 'activity');
  });
});
