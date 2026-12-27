import assert from 'node:assert/strict';
import { test } from 'node:test';

import { shouldLoadNewBuild } from '~/utils/newBuild';

const afterDeploy = {
  from: 'https://splitpro.test/groups/1?tab=stats#top',
  to: '/groups/1/stats',
  hasNewBuild: true,
  isOnline: true,
  isPageInUse: false,
};

void test('After a deploy: loads another page, whatever form its URL has', () => {
  ['/groups/1/stats', '/groups/2?x=1#y', '/add?groupId=1', 'expenses/5', 'https://splitpro.test/']
    .map((to) => shouldLoadNewBuild({ ...afterDeploy, to }))
    .forEach((loads) => assert.equal(loads, true));
});

void test('After a deploy: leaves the same page, shallow changes and other sites alone', () => {
  ['/groups/1', '/groups/1?tab=stats&q=2', '#bottom', '?q=2', 'https://example.test/groups/2']
    .map((to) => shouldLoadNewBuild({ ...afterDeploy, to }))
    .forEach((loads) => assert.equal(loads, false));
  assert.equal(shouldLoadNewBuild({ ...afterDeploy, shallow: true }), false);
});

void test('Never loads without a new build, offline, or over something entered or being saved', () => {
  [
    { hasNewBuild: false },
    { isOnline: false },
    { isPageInUse: true },
    { from: 'https://splitpro.test/add' },
    { from: 'https://splitpro.test/add?groupId=1' },
  ].forEach((change) => assert.equal(shouldLoadNewBuild({ ...afterDeploy, ...change }), false));
});
