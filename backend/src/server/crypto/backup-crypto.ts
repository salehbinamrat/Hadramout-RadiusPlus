import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

/**
 * Authenticated Backup Encryption (AES-256-GCM + Gzip + SHA-256) — Hadramout RADIUS
 *
 * Binary Envelope Format (HRBK1):
 *   [0..4]   Magic bytes: "HRBK1" (5 bytes)
 *   [5..16]  Random IV (12 bytes)
 *   [17..32] GCM Auth Tag (16 bytes)
 *   [33..64] SHA-256 of plaintext SQL (32 bytes)
 *   [65..]   AES-256-GCM ciphertext of gzip-compressed SQL payload
 *
 * Key Rotation Support:
 *   - Encryption always uses the active primary key (`BACKUP_ENCRYPTION_KEY`, falling back
 *     to `SECRET_VAULT_KEY` or `NEXTAUTH_SECRET` if not yet separated).
 *   - Decryption tries the primary key first, then any comma-separated keys in
 *     `BACKUP_ENCRYPTION_LEGACY_KEYS` so rotating keys never orphans older backups.
 *
 * Fail-closed: any tampered byte, truncated file, wrong key, or checksum
 * mismatch immediately throws an Arabic error before touching MariaDB.
 */

export const MAGIC = Buffer.from('HRBK1', 'ascii');
export const IV_LEN = 12;
export const TAG_LEN = 16;
const SHA_LEN = 32;
export const HEADER_LEN = MAGIC.length + IV_LEN + TAG_LEN + SHA_LEN;
const KEY_SALT = 'hadramout-radius-backup-v1';

export function isDedicatedBackupKeyConfigured(): boolean {
  const key = process.env.BACKUP_ENCRYPTION_KEY;
  return Boolean(key && key.trim().length >= 12);
}

export function deriveBackupKey(rawKey?: string): Buffer {
  const source =
    rawKey ||
    process.env.BACKUP_ENCRYPTION_KEY ||
    process.env.SECRET_VAULT_KEY ||
    process.env.NEXTAUTH_SECRET;

  if (!source || source.trim().length < 12) {
    throw new Error('مفتاح تشفير النسخ الاحتياطي غير مضبوط (BACKUP_ENCRYPTION_KEY أو SECRET_VAULT_KEY).');
  }
  return scryptSync(source.trim(), KEY_SALT, 32);
}

export function getCandidateDecryptionKeys(rawKey?: string): Buffer[] {
  const rawCandidates: string[] = [];
  if (rawKey && rawKey.trim().length >= 12) {
    rawCandidates.push(rawKey.trim());
  } else {
    for (const candidate of [
      process.env.BACKUP_ENCRYPTION_KEY,
      process.env.SECRET_VAULT_KEY,
      process.env.NEXTAUTH_SECRET,
    ]) {
      if (candidate && candidate.trim().length >= 12 && !rawCandidates.includes(candidate.trim())) {
        rawCandidates.push(candidate.trim());
      }
    }
    const legacy = (process.env.BACKUP_ENCRYPTION_LEGACY_KEYS || '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length >= 12);
    for (const oldKey of legacy) {
      if (!rawCandidates.includes(oldKey)) {
        rawCandidates.push(oldKey);
      }
    }
  }

  if (rawCandidates.length === 0) {
    throw new Error('مفتاح تشفير النسخ الاحتياطي غير مضبوط (BACKUP_ENCRYPTION_KEY أو SECRET_VAULT_KEY).');
  }
  return rawCandidates.map((k) => scryptSync(k, KEY_SALT, 32));
}

export function isEncryptedBackupHeader(buf: Buffer): boolean {
  return buf.length >= HEADER_LEN && buf.subarray(0, MAGIC.length).equals(MAGIC);
}

export function encryptBackupBuffer(plainSql: Buffer, rawKey?: string): {
  encrypted: Buffer;
  plaintextSha256: string;
} {
  const key = deriveBackupKey(rawKey);
  const plaintextHash = createHash('sha256').update(plainSql).digest();
  const compressed = gzipSync(plainSql, { level: 6 });
  const iv = randomBytes(IV_LEN);

  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.concat([MAGIC, plaintextHash]));
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const encrypted = Buffer.concat([MAGIC, iv, authTag, plaintextHash, ciphertext]);
  return {
    encrypted,
    plaintextSha256: plaintextHash.toString('hex'),
  };
}

export function decryptBackupBuffer(encrypted: Buffer, rawKey?: string): {
  plainSql: Buffer;
  plaintextSha256: string;
} {
  if (!isEncryptedBackupHeader(encrypted)) {
    throw new Error('ملف النسخة الاحتياطية المشفرة تالف أو بصيغة غير مدعومة.');
  }

  const keys = getCandidateDecryptionKeys(rawKey);
  let offset = MAGIC.length;
  const iv = encrypted.subarray(offset, offset + IV_LEN);
  offset += IV_LEN;
  const authTag = encrypted.subarray(offset, offset + TAG_LEN);
  offset += TAG_LEN;
  const expectedHash = encrypted.subarray(offset, offset + SHA_LEN);
  offset += SHA_LEN;
  const ciphertext = encrypted.subarray(offset);

  let compressed: Buffer | null = null;
  for (const key of keys) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(Buffer.concat([MAGIC, expectedHash]));
      decipher.setAuthTag(authTag);
      compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      break;
    } catch {
      // Try next rotation key
    }
  }

  if (!compressed) {
    throw new Error('فشل فك تشفير النسخة الاحتياطية: المفتاح غير صحيح أو تم العبث بالملف.');
  }

  let plainSql: Buffer;
  try {
    plainSql = gunzipSync(compressed);
  } catch {
    throw new Error('فشل فك ضغط بيانات النسخة الاحتياطية بعد فك التشفير.');
  }

  const actualHash = createHash('sha256').update(plainSql).digest();
  if (!actualHash.equals(expectedHash)) {
    throw new Error('فشل التحقق من سلامة بصمة SHA-256 للنسخة الاحتياطية.');
  }

  return {
    plainSql,
    plaintextSha256: actualHash.toString('hex'),
  };
}
