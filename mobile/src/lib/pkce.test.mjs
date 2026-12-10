// Run with `node --test src/lib/pkce.test.mjs` (Node 22.18+ strips the TypeScript types).
// The app's half of PKCE must agree with the server's (RFC 7636), or no one can sign in.
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { it } from 'node:test';

import {
  VERIFIER_BYTE_LENGTH,
  VERIFIER_PATTERN,
  createCodeChallenge,
  createCodeVerifier,
} from './pkce.ts';

const sha256 = (data) => webcrypto.subtle.digest('SHA-256', data);

it('should make the RFC 7636 challenge, and the server one for generated verifiers', async () => {
  assert.equal(
    await createCodeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk', sha256),
    'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  );
  for (const length of [VERIFIER_BYTE_LENGTH, 43, 128]) {
    const verifier = createCodeVerifier(webcrypto.getRandomValues(new Uint8Array(length)));
    assert.equal(verifier.length, length);
    assert.match(verifier, VERIFIER_PATTERN);
    const server = createHash('sha256').update(verifier).digest('base64url');
    assert.equal(await createCodeChallenge(verifier, sha256), server);
  }
  assert.throws(() => createCodeVerifier(new Uint8Array(42)));
  assert.throws(() => createCodeVerifier(new Uint8Array(129)));
});
