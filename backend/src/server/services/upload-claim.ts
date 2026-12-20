import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Proof of who may attach a new file. A filename is NEVER a download grant.
// Existing references remain readable after expiry or key rotation subject
// to the live owner, permissions and scope of the containing record.
const lifetime = 24 * 60 * 60 * 1000;

function signature(principal: string, directory: string, stem: string, extension: string) {
  const key = process.env.NEXTAUTH_SECRET;
  if (!key || !principal) throw new Error('Upload identity unavailable');
  return createHmac('sha256', key)
    .update(JSON.stringify(['upload-v1', principal, directory, stem, extension]))
    .digest('hex');
}

export function claimedFilename(principal: string, directory: string, extension: string): string {
  if (!/^(?:jpe?g|png|gif|webp|pdf)$/.test(extension)) throw new Error('Unsupported file type');
  const stem = Date.now() + '-' + randomBytes(16).toString('hex');
  return stem + '-' + signature(principal, directory, stem, extension) + '.' + extension;
}

export function validUploadClaim(path: unknown, principal: string, directory: string): boolean {
  const prefix = '/uploads/' + directory + '/';
  if (!principal || !process.env.NEXTAUTH_SECRET || typeof path !== 'string' || !path.startsWith(prefix)) return false;
  const match = /^((\d{13})-[a-f0-9]{32})-([a-f0-9]{64})\.(jpe?g|png|gif|webp|pdf)$/.exec(path.slice(prefix.length));
  if (!match || path !== prefix + match[0]) return false;
  const age = Date.now() - Number(match[2]);
  return age >= 0 && age < lifetime &&
    timingSafeEqual(Buffer.from(match[3], 'hex'), Buffer.from(signature(principal, directory, match[1], match[4]), 'hex'));
}

type Documents = { idCardPhoto?: unknown; installationPhotos?: unknown };

export function validSubscriberDocuments(principal: string, next: Documents, previous?: Documents): boolean {
  const card = next.idCardPhoto;
  if (card && card !== previous?.idCardPhoto && !validUploadClaim(card, principal, 'pppoe-customers/id-cards')) return false;
  const photos = next.installationPhotos;
  if (photos == null) return true;
  const existing = new Set(Array.isArray(previous?.installationPhotos) ? previous.installationPhotos : []);
  return Array.isArray(photos) && new Set(photos).size === photos.length &&
    photos.every(photo => typeof photo === 'string' &&
      (existing.has(photo) || validUploadClaim(photo, principal, 'pppoe-customers/installations')));
}
