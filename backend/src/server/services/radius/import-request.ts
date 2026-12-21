import { ImportFormatError } from './voucher-import';
import { maxFileSize } from './voucher-file';

// Enforce a bound even with chunked requests before multipart/JSON decoding.
export async function boundedImportBody(request: Request) {
  const max = maxFileSize + 64 * 1024;
  const reader = request.body?.getReader();
  if (!reader || Number(request.headers.get('content-length')) > max)
    throw new ImportFormatError('أرسل ملفًا واحدًا بحجم لا يتجاوز 4 ميغابايت.');
  let size = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw new ImportFormatError('الحد الأقصى لحجم الملف 4 ميغابايت.');
    }
    chunks.push(value);
  }
  return new Response(Buffer.concat(chunks), { headers: { 'Content-Type': request.headers.get('content-type') || '' } });
}
