// oauthStore.ts — encrypted credential blob per source, persisted in oauth_tokens.
//
// Plaintext never lands in the DB: the JSON payload is AES-256-GCM-encrypted
// with a 32-byte key from $SETUP_ENCRYPTION_KEY (hex). IV + auth tag are
// per-message and stored alongside the ciphertext. Decryption requires the
// same env var; rotate the key + re-save all rows on rotation.
//
// Schema: see db/003_oauth_and_kind.sql (oauth_tokens table).

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { query } from '../db/index.js';

const ALGO = 'aes-256-gcm';
const KEY_HEX = process.env.SETUP_ENCRYPTION_KEY;

// Fail loudly if the key isn't set. Better at boot than at first save attempt
// when the user has already clicked Save in the UI.
if (!KEY_HEX || Buffer.from(KEY_HEX, 'hex').length !== 32) {
  throw new Error(
    'SETUP_ENCRYPTION_KEY required: 64-char hex string (32 bytes). ' +
      'Generate with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
  );
}
const KEY: Buffer = Buffer.from(KEY_HEX, 'hex');

// Pure crypto halves, split out so oauthStore.test.ts can check them without a DB.
export function encrypt(payload: Record<string, unknown>): { ct: Buffer; iv: Buffer; authTag: Buffer } {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, KEY, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf-8');
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { ct, iv, authTag: cipher.getAuthTag() };
}

export function decrypt(ct: Buffer, iv: Buffer, authTag: Buffer): Record<string, unknown> {
  const decipher = createDecipheriv(ALGO, KEY, iv);
  decipher.setAuthTag(authTag);
  const pt = Buffer.concat([decipher.update(ct), decipher.final()]);
  return JSON.parse(pt.toString('utf-8')) as Record<string, unknown>;
}

export async function saveToken(source: string, payload: Record<string, unknown>): Promise<void> {
  const { ct, iv, authTag } = encrypt(payload);

  await query(
    `INSERT INTO oauth_tokens (source, encrypted_blob, iv, auth_tag)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (source) DO UPDATE SET
       encrypted_blob = EXCLUDED.encrypted_blob,
       iv = EXCLUDED.iv,
       auth_tag = EXCLUDED.auth_tag,
       updated_at = NOW()`,
    [source, ct, iv, authTag],
  );
}

export async function loadToken(source: string): Promise<Record<string, unknown> | null> {
  const { rows } = await query<{
    encrypted_blob: Buffer;
    iv: Buffer;
    auth_tag: Buffer;
  }>(
    'SELECT encrypted_blob, iv, auth_tag FROM oauth_tokens WHERE source = $1',
    [source],
  );
  if (rows.length === 0) return null;

  const { encrypted_blob, iv, auth_tag } = rows[0];
  return decrypt(encrypted_blob, iv, auth_tag);
}

export async function deleteToken(source: string): Promise<void> {
  await query('DELETE FROM oauth_tokens WHERE source = $1', [source]);
}

export async function listConfigured(): Promise<string[]> {
  const { rows } = await query<{ source: string }>(
    'SELECT source FROM oauth_tokens ORDER BY source',
  );
  return rows.map((r) => r.source);
}

// Most-recent import timestamp per source, derived from `items` rather than
// touching oauth_tokens (which has no notion of "last used"). Used by the
// SetupView "imported 3d ago" pill.
export async function lastImportBySource(): Promise<Record<string, string | null>> {
  const { rows } = await query<{ source_type: string; last: string | null }>(
    `SELECT source_type, MAX(updated_at) AS last
     FROM items
     GROUP BY source_type`,
  );
  const out: Record<string, string | null> = {};
  for (const r of rows) out[r.source_type] = r.last;
  return out;
}
