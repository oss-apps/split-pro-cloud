/**
 * The app's sign-in: only the app's own redirect gets a code, PKCE binds the code to the device
 * that started the sign-in, and nothing signed or derived can be forged.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';

import {
  generateOpaqueToken,
  handoffIdentifier,
  handoffUserId,
  isValidChallenge,
  isValidHandoffCode,
  parseAppleAudiences,
  parseMobileRedirect,
  pkceChallenge,
  readChallengeCookie,
  signChallengeCookie,
  verifierMatchesChallenge,
} from '~/server/mobileAuthTokens';

// RFC 7636, appendix B
const RFC_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const RFC_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

const EXPO_GO_REDIRECTS = [
  'exp://192.168.1.20:8081/--/oauth-callback',
  'exp://u.expo.dev/abc/--/oauth-callback',
  'exp://evil.example.com/--/oauth-callback',
];

const REJECTED_REDIRECTS = [
  'https://evil.example',
  'https://evil.example/splitpro://oauth-callback',
  'http://localhost:3000',
  'javascript:alert(1)',
  'data:text/html,hi',
  '//evil.example',
  'splitpro.evil.example',
  'splitprox://oauth-callback',
  'exps://u.expo.dev',
  ' splitpro://oauth-callback',
  'splitpro://oauth-callback\n',
  '',
  undefined,
  ['splitpro://oauth-callback'],
];

void it('sends codes only to the app redirect (and Expo Go only in development)', () => {
  assert.equal(
    parseMobileRedirect('splitpro://oauth-callback', false)?.href,
    'splitpro://oauth-callback',
  );
  [
    'splitpro://',
    'splitpro://auth',
    'splitpro://oauth-callback/',
    'splitpro:///oauth-callback',
    'splitpro://oauth-callback?code=planted',
    'splitpro://oauth-callback#x',
    'splitpro://oauth-callback.evil',
    'splitpro://user@oauth-callback',
    ...EXPO_GO_REDIRECTS,
    ...REJECTED_REDIRECTS,
  ].forEach((redirect) => {
    assert.equal(parseMobileRedirect(redirect, false), null, String(redirect));
  });
  EXPO_GO_REDIRECTS.forEach((redirect) => assert.ok(parseMobileRedirect(redirect, true), redirect));
  ['splitpro://auth', ...REJECTED_REDIRECTS].forEach((redirect) => {
    assert.equal(parseMobileRedirect(redirect, true), null, String(redirect));
  });
  // Expo Go's bundle id is no Apple audience outside development
  assert.deepEqual(parseAppleAudiences('app.splitpro, host.exp.Exponent', false), ['app.splitpro']);
});

void it('binds a code to its PKCE verifier, per RFC 7636', () => {
  assert.equal(pkceChallenge(RFC_VERIFIER), RFC_CHALLENGE);
  assert.ok(isValidChallenge(RFC_CHALLENGE));
  assert.ok(verifierMatchesChallenge(RFC_VERIFIER, RFC_CHALLENGE));
  assert.ok(!verifierMatchesChallenge(`${RFC_VERIFIER.slice(0, -1)}A`, RFC_CHALLENGE));
  assert.ok(!verifierMatchesChallenge('short', pkceChallenge('short')));
  assert.ok(!verifierMatchesChallenge(`${'a'.repeat(43)} `, pkceChallenge(`${'a'.repeat(43)} `)));
  assert.ok(!isValidChallenge(`${RFC_CHALLENGE}=`));
  assert.ok(!isValidChallenge(RFC_CHALLENGE.replace('-', '+')));
  assert.ok(!isValidChallenge(RFC_CHALLENGE.slice(1)));
});

void it('refuses forged challenge cookies, handoff codes and handoff identifiers', () => {
  const secret = 'test-secret';
  const value = signChallengeCookie(RFC_CHALLENGE, 1_700_000_000_000, secret);
  assert.deepEqual(readChallengeCookie(value, secret), {
    challenge: RFC_CHALLENGE,
    issuedAt: 1_700_000_000_000,
  });
  const [challenge, issuedAt, signature] = value.split('.');
  [
    undefined,
    '',
    RFC_CHALLENGE,
    `${challenge}.${issuedAt}`,
    `${challenge}.0.${signature}`,
    `${pkceChallenge('a'.repeat(43))}.${issuedAt}.${signature}`,
    `${challenge}.${issuedAt}.${signature}x`,
    `${value}.extra`,
    signChallengeCookie(RFC_CHALLENGE, 1_700_000_000_000, 'other-secret'),
  ].forEach((cookie) => {
    assert.equal(readChallengeCookie(cookie, secret), null, String(cookie));
  });

  assert.ok(isValidHandoffCode(generateOpaqueToken()));
  assert.ok(!isValidHandoffCode('ABC234'));
  assert.ok(!isValidHandoffCode(generateOpaqueToken().toUpperCase()));
  assert.ok(!isValidHandoffCode(`${generateOpaqueToken()}0`));

  const identifier = handoffIdentifier(RFC_CHALLENGE, 42);
  assert.equal(handoffUserId(identifier, RFC_CHALLENGE), 42);
  assert.equal(handoffUserId(identifier, pkceChallenge('a'.repeat(43))), null);
  assert.equal(handoffUserId('someone@example.com', RFC_CHALLENGE), null);
  assert.equal(handoffUserId(`mobile-handoff:${RFC_CHALLENGE}:42x`, RFC_CHALLENGE), null);
});
