import type { NextRequest } from 'next/server';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { UPLOAD_DIR } from '@/lib/upload-dir';
import { canReadUpload } from '@/server/services/private-upload-access';

export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'Vary': 'Cookie, Authorization',
};
const missing = () => new Response(null, { status: 404, headers });
const mime = new Map([
  ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'],
  ['webp', 'image/webp'], ['gif', 'image/gif'], ['pdf', 'application/pdf'],
]);

type Context = { params: Promise<{ path: string[] }> };

export async function GET(request: NextRequest, { params }: Context) {
  try {
    const { path } = await params;
    if (!Array.isArray(path) || path.length < 2 || path.length > 3 ||
        path.some(part => !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,190}$/.test(part) || part.includes('..'))) return missing();
    const directory = path.slice(0, -1).join('/');
    if (!/^(?:pppoe-customers\/(?:id-cards|installations)|topup-proofs|registrations|payment-proofs|payments|tickets|(?:attendance|face-ref)\/\d{4}-\d{2})$/.test(directory)) return missing();
    const extension = path.at(-1)?.split('.').pop()?.toLowerCase() ?? '';
    const type = mime.get(extension);
    if (!type || !(await canReadUpload(request, '/uploads/' + path.join('/')))) return missing();

    // Never fall back to the public directory. Refuse symbolic links in
    // any segment, non-regular files, oversized data and hard-link aliases.
    const root = await realpath(/*turbopackIgnore: true*/ UPLOAD_DIR);
    const target = join(/*turbopackIgnore: true*/ root, ...path);
    if (await realpath(/*turbopackIgnore: true*/ target) !== target) return missing();
    const file = await open(/*turbopackIgnore: true*/ target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > 10 * 1024 * 1024) return missing();
      const data = await file.readFile();
      if (data.length !== stat.size) return missing();
      return new Response(new Uint8Array(data), { headers: {
        ...headers, 'Content-Type': type, 'Content-Length': String(data.length),
        'Content-Disposition': extension === 'pdf' ? 'attachment; filename="attachment.pdf"' : 'inline',
      } });
    } finally {
      await file.close();
    }
  } catch {
    // Do not disclose the object path, account identifier or underlying I/O error.
    return missing();
  }
}
