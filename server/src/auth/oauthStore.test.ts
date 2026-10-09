// oauthStore.test.ts — runnable self-check for the AES-256-GCM credential
// crypto. Run with: `tsx server/src/auth/oauthStore.test.ts`. No DB needed.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

// Throwaway key so the module's boot check passes; set before the import.
process.env.SETUP_ENCRYPTION_KEY = randomBytes(32).toString('hex');
const { encrypt, decrypt } = await import('./oauthStore.js');

let passed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n    ${(e as Error).message}`); process.exitCode = 1; }
}

const payload = { access_token: 'ya29.secret', refresh_token: 'r', expires_at: 123 };

test('round-trip returns the original payload', () => {
  const { ct, iv, authTag } = encrypt(payload);
  assert.deepEqual(decrypt(ct, iv, authTag), payload);
});

test('ciphertext does not contain the plaintext', () => {
  assert.ok(!encrypt(payload).ct.toString('utf-8').includes('ya29.secret'));
});

test('fresh IV per message', () => {
  assert.notDeepEqual(encrypt(payload).iv, encrypt(payload).iv);
});

test('tampered ciphertext is rejected', () => {
  const { ct, iv, authTag } = encrypt(payload);
  ct[0] ^= 0xff;
  assert.throws(() => decrypt(ct, iv, authTag));
});

test('tampered auth tag is rejected', () => {
  const { ct, iv, authTag } = encrypt(payload);
  authTag[0] ^= 0xff;
  assert.throws(() => decrypt(ct, iv, authTag));
});

console.log(`\n${passed} passed`);
