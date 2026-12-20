import sharp from 'sharp';

const maxBytes = 5 * 1024 * 1024;
const formats = new Map([
  ['image/jpeg', 'jpeg'], ['image/jpg', 'jpeg'], ['image/png', 'png'],
  ['image/webp', 'webp'], ['image/gif', 'gif'],
]);

/** Decode the whole photo, drop metadata, and derive its suffix from the
 * encoded bytes. A user-supplied name never enters an upload path. */
export async function readMobilePhoto(form: FormData, source: 'admin' | 'technician') {
  const file = form.get('file');
  const kind = form.get('type') ?? (source === 'admin' ? 'installation' : 'ticket');
  if (form.getAll('file').length !== 1 || !file || typeof file === 'string' || !file.size) {
    return { error: 'اختر صورة واحدة غير فارغة.' } as const;
  }
  if (form.getAll('type').length > 1 ||
      (kind !== 'idCard' && kind !== 'installation' && !(kind === 'ticket' && source === 'technician'))) {
    return { error: 'نوع الرفع غير معروف.' } as const;
  }
  if (file.size > maxBytes) return { error: 'الحد الأقصى لحجم الصورة 5 ميجابايت.' } as const;

  const invalid = { error: 'تعذر قراءة الصورة أو التحقق من نوعها.' } as const;
  const format = formats.get(file.type);
  if (!format || (format === 'gif' && source !== 'technician')) return invalid;
  try {
    const input = sharp(Buffer.from(await file.arrayBuffer()), { animated: true, limitInputPixels: 32_000_000 });
    const meta = await input.metadata();
    if (meta.format !== format) return invalid;
    // Retain all frames for animated technician uploads.
    if ((meta.pages ?? 1) === 1) input.rotate();
    const { data, info } = await input.toBuffer({ resolveWithObject: true });
    if (info.format !== format || data.length > maxBytes) return invalid;
    return { kind, data, extension: info.format === 'jpeg' ? 'jpg' : info.format } as const;
  } catch {
    return invalid;
  }
}
