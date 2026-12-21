import crypto from 'node:crypto';

const ENVELOPE_PREFIX = 'enc:v1:';
const IV_BYTES = 12;
const KEY_BYTES = 32;
const KEY_SALT = 'hadramout-radius2-secret-vault-v1';

/**
 * NOTE ON FREERADIUS `nas.secret`:
 * The `router` table maps to FreeRADIUS `nas`, and FreeRADIUS `rlm_sql` reads `nas.secret`
 * directly from MariaDB in plaintext. Therefore `router.password` (MikroTik API password)
 * and external provider credentials (`whatsapp_providers.apiKey`, etc.) are encrypted at rest
 * with this vault, while `router.secret` remains readable by FreeRADIUS SQL.
 */

function deriveKey(masterSecret: string): Buffer {
  const normalized = masterSecret.trim();
  if (normalized.length < 16) {
    throw new Error('Secret vault master key must be at least 16 characters');
  }
  return crypto.scryptSync(normalized, KEY_SALT, KEY_BYTES);
}

/**
 * Resolves the active master key from environment variables.
 * Prefers SECRETS_ENCRYPTION_KEY and falls back to NEXTAUTH_SECRET.
 */
export function resolveVaultMasterKey(env: NodeJS.ProcessEnv = process.env): string {
  const key = env.SECRETS_ENCRYPTION_KEY || env.NEXTAUTH_SECRET || '';
  if (key.trim().length < 16) {
    throw new Error(
      'Missing or too-short SECRETS_ENCRYPTION_KEY (or NEXTAUTH_SECRET) for secret vault',
    );
  }
  return key.trim();
}

export function isEncryptedSecret(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(ENVELOPE_PREFIX);
}

/**
 * Encrypts a sensitive credential (router API password, provider API key)
 * using authenticated AES-256-GCM. Returns an idempotent versioned envelope.
 */
export function encryptSecret(plaintext: string, masterSecret?: string): string {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    return plaintext;
  }
  if (isEncryptedSecret(plaintext)) {
    return plaintext;
  }
  const key = deriveKey(masterSecret ?? resolveVaultMasterKey());
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENVELOPE_PREFIX}${iv.toString('base64url')}:${authTag.toString('base64url')}:${ciphertext.toString('base64url')}`;
}

/**
 * Encrypts when a vault master key is configured (mandatory in production).
 * Allows non-production local tests without env secrets to remain functional.
 */
export function encryptSecretIfConfigured(
  plaintext: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (plaintext === null || plaintext === undefined || plaintext === '') {
    return plaintext ?? null;
  }
  if (isEncryptedSecret(plaintext)) {
    return plaintext;
  }
  const candidate = (env.SECRETS_ENCRYPTION_KEY || env.NEXTAUTH_SECRET || '').trim();
  if (candidate.length >= 16) {
    return encryptSecret(plaintext, candidate);
  }
  if (env.NODE_ENV === 'production') {
    throw new Error('SECRETS_ENCRYPTION_KEY or NEXTAUTH_SECRET (>=16 chars) is required in production');
  }
  return plaintext;
}

/**
 * Decrypts a versioned AES-256-GCM secret envelope.
 * Transparently passes through legacy unencrypted plaintext values for zero-downtime migration,
 * while failing closed on malformed or tampered `enc:v1:` payloads.
 */
export function decryptSecret(stored: string, masterSecret?: string): string {
  if (typeof stored !== 'string' || stored.length === 0) {
    return stored;
  }
  if (!isEncryptedSecret(stored)) {
    return stored;
  }
  return decryptEnvelope(stored, () => deriveKey(masterSecret ?? resolveVaultMasterKey()));
}

function decryptEnvelope(stored: string, getKey: () => Buffer): string {
  const payload = stored.slice(ENVELOPE_PREFIX.length);
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted secret envelope');
  }
  const [ivB64, tagB64, ctB64] = parts;
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(ctB64, 'base64url');

  if (iv.length !== IV_BYTES || authTag.length !== 16) {
    throw new Error('Invalid AES-256-GCM IV or authentication tag length');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}

/**
 * Scope one asynchronous derivation to a single collection batch. Each
 * envelope is still authenticated independently. Never cache any plaintext,
 * keep a process-wide key, or allow a reader to outlive its batch.
 */
export async function withVaultReader<T>(
  run: (read: (stored: string) => Promise<string>) => Promise<T>,
): Promise<T> {
  let active = true;
  let source: string | undefined;
  let pending: Promise<Buffer> | undefined;
  async function read(stored: string) {
    if (!active || !isEncryptedSecret(stored)) throw new Error('Encrypted batch input required');
    if (!pending) {
      source = resolveVaultMasterKey();
      const master = source;
      pending = new Promise<Buffer>((resolve, reject) => {
        crypto.scrypt(master, KEY_SALT, KEY_BYTES, (err, key) => err ? reject(err) : resolve(key));
      });
    }
    const key = await pending;
    if (!active || source !== resolveVaultMasterKey()) throw new Error('Vault batch expired');
    return decryptEnvelope(stored, () => key);
  }
  try {
    return await run(read);
  } finally {
    active = false;
    source = undefined;
    if (pending) await pending.then(key => key.fill(0), () => undefined);
  }
}

/**
 * Null-safe decryption helper for runtime services.
 * Supports optional fallback key `SECRETS_ENCRYPTION_KEY_PREVIOUS` during key rotation.
 */
export function decryptSecretSafe(
  stored: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (!stored) return '';
  if (!isEncryptedSecret(stored)) return stored;
  const primary = (env.SECRETS_ENCRYPTION_KEY || env.NEXTAUTH_SECRET || '').trim();
  try {
    return decryptSecret(stored, primary);
  } catch (primaryErr) {
    const previous = (env.SECRETS_ENCRYPTION_KEY_PREVIOUS || '').trim();
    if (previous.length >= 16) {
      return decryptSecret(stored, previous);
    }
    throw primaryErr;
  }
}

/**
 * Re-encrypts a stored secret (plaintext or `enc:v1:`) under a new master key for key rotation.
 */
export function rotateSecret(
  stored: string,
  oldMasterSecret: string,
  newMasterSecret: string,
): string {
  if (!stored) return stored;
  const plain = decryptSecret(stored, oldMasterSecret);
  return encryptSecret(plain, newMasterSecret);
}

/**
 * Explicit rollback helper that decrypts an `enc:v1:` envelope back to plaintext
 * for operator-authorized rollback procedures.
 */
export function decryptSecretForRollback(stored: string, masterSecret?: string): string {
  return decryptSecret(stored, masterSecret);
}

/**
 * Masks a secret for safe audit logs or admin UI display without leaking credentials.
 */
export function maskSecret(value: string | null | undefined, visibleTail = 4): string {
  if (!value) return '';
  if (isEncryptedSecret(value)) return '•••••••• (مشفّر)';
  if (value.length <= visibleTail) return '•'.repeat(Math.max(4, value.length));
  return `${'•'.repeat(Math.min(8, value.length - visibleTail))}${value.slice(-visibleTail)}`;
}
