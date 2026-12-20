import 'server-only';
import sharp from 'sharp';

/** Some multipart clients omit Content-Type. Determine the extension from
 * the bytes, decode the entire image, strip metadata and bound both sizes. */
export async function readReceiptUpload(file: FormDataEntryValue | null, ticket = false) {
  const limit = (ticket ? 10 : 5) * 1024 * 1024;
  if (!file || typeof file === 'string' || !file.size || file.size > limit) return null;
  try {
    const input = Buffer.from(await file.arrayBuffer());
    // PDF ticket files are downloads only. Never permit them for receipts.
    if (ticket && input.subarray(0, 5).equals(Buffer.from('%PDF-')) &&
        input.subarray(-1024).includes('%%EOF')) return { data: input, extension: 'pdf' };
    const image = sharp(input, { limitInputPixels: 32_000_000 });
    const { format } = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format)) return null;
    const data = await image.rotate().toBuffer();
    return data.length > limit ? null : { data, extension: format === 'jpeg' ? 'jpg' : format };
  } catch {
    return null;
  }
}
