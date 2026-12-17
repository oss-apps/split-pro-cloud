import assert from 'node:assert/strict';
import test from 'node:test';
import { isAllowedPushEndpoint } from '~/server/notification';

void test('web push only goes to https endpoints on public hosts', () => {
  for (const endpoint of [
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://web.push.apple.com/QK1',
    'https://updates.push.services.mozilla.com/wpush/v2/x',
    'https://wns2-par02p.notify.windows.com/w/?token=x',
  ]) {
    assert.equal(isAllowedPushEndpoint(endpoint), true, endpoint);
  }
  for (const endpoint of [
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://127.0.0.1/x',
    'https://[::1]/x',
    'https://localhost/x',
    'https://split-pro.railway.internal:3000/api',
    'https://user:pass@fcm.googleapis.com/x',
    'file:///etc/passwd',
    42,
  ]) {
    assert.equal(isAllowedPushEndpoint(endpoint), false, String(endpoint));
  }
});
