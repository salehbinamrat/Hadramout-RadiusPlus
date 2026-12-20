// Hadramout RADIUS — Voucher Visual Layout Geometry & A4 Print Compiler (millimetres)

export type CardSize = { width: number; height: number };

export type CardField =
  | 'username'
  | 'password'
  | 'profile'
  | 'price'
  | 'validity'
  | 'quota'
  | 'duration'
  | 'serial'
  | 'network'
  | 'agentContact'
  | 'qr'
  | 'custom';

export type CardElement = {
  id: string;
  field: CardField;
  x: number;
  y: number;
  width: number;
  height: number;
  fontPt: number;
  fontFamily?: string;
  color: string;
  bold: boolean;
  align: 'left' | 'center' | 'right';
  text: string;
};

export interface A4PrintSettings {
  columns: number;
  rows: number;
  marginMm: number;
  gapMm: number;
}

export const DEFAULT_A4_SETTINGS: A4PrintSettings = {
  columns: 3,
  rows: 7,
  marginMm: 6,
  gapMm: 3,
};

export const CARD_FONTS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'Cairo, sans-serif', label: 'Cairo (عربي حديث)' },
  { value: 'Tajawal, sans-serif', label: 'Tajawal (تجوال)' },
  { value: 'monospace', label: 'Monospace (أكواد)' },
  { value: 'Arial, sans-serif', label: 'Arial' },
];

export const CARD_FIELDS: ReadonlyArray<{ key: CardField; label: string; sample: string; token: string }> = [
  { key: 'username', label: 'اسم المستخدم', sample: 'USER1234', token: '{{username}}' },
  { key: 'password', label: 'كلمة المرور', sample: 'PASS5678', token: '{{password}}' },
  { key: 'profile', label: 'اسم الباقة', sample: 'باقة 5 GiB', token: '{{profile}}' },
  { key: 'price', label: 'سعر الكرت', sample: '500', token: '{{price}}' },
  { key: 'quota', label: 'حجم البيانات', sample: '5 GiB', token: '{{quota}}' },
  { key: 'duration', label: 'مدة الاستخدام', sample: '24 ساعة', token: '{{duration}}' },
  { key: 'validity', label: 'الصلاحية', sample: '7 أيام', token: '{{validity}}' },
  { key: 'serial', label: 'الرقم التسلسلي', sample: 'SN-0001', token: '{{serial}}' },
  { key: 'agentContact', label: 'اسم الوكيل ورقم التواصل بإذن الإدارة', sample: 'الوكيل · 7XXXXXXXX', token: '{{agentContact}}' },
  { key: 'network', label: 'اسم الشبكة', sample: 'حضرموت راديوس', token: '{{network}}' },
  { key: 'qr', label: 'رمز QR', sample: 'QR', token: '{{qr}}' },
  { key: 'custom', label: 'نص مخصص', sample: 'للدعم الفني', token: '' },
];

export const CARD_DEFAULT_SIZE: CardSize = { width: 60, height: 35 };
export const MAX_CARD_IMAGE_BYTES = 5 * 1024 * 1024;

const clamp = (n: number, min: number, max: number, fallback: number) =>
  Math.round(Math.min(max, Math.max(min, Number.isFinite(n) ? n : fallback)) * 100) / 100;

export function normalizeCardSize(size: CardSize): CardSize {
  return {
    width: clamp(size.width, 20, 210, 60),
    height: clamp(size.height, 10, 297, 35),
  };
}

export function constrainElement(e: CardElement, size: CardSize): CardElement {
  const s = normalizeCardSize(size);
  const width = clamp(e.width, 2, s.width, 20);
  const height = clamp(e.height, 2, s.height, 6);
  return {
    ...e,
    width,
    height,
    x: clamp(e.x, 0, s.width - width, 0),
    y: clamp(e.y, 0, s.height - height, 0),
    fontPt: clamp(e.fontPt, 4, 72, 10),
    fontFamily: e.fontFamily || 'Cairo, sans-serif',
    color: /^#[0-9a-fA-F]{6}$/.test(e.color) ? e.color : '#000000',
  };
}

export function moveCardElement(
  e: CardElement,
  size: CardSize,
  dxPx: number,
  dyPx: number,
  previewWidth: number,
  previewHeight: number,
): CardElement {
  if (![dxPx, dyPx, previewWidth, previewHeight].every(Number.isFinite) || previewWidth <= 0 || previewHeight <= 0) {
    return constrainElement(e, size);
  }
  return constrainElement(
    { ...e, x: e.x + (dxPx * size.width) / previewWidth, y: e.y + (dyPx * size.height) / previewHeight },
    size,
  );
}

export function sampleCardElement(field: CardField, id: string, size: CardSize): CardElement {
  const isQr = field === 'qr';
  return constrainElement(
    {
      id,
      field,
      x: 3,
      y: 3,
      width: isQr ? Math.min(16, size.width) : Math.min(34, size.width),
      height: isQr ? Math.min(16, size.height) : 6,
      fontPt: 10,
      fontFamily: field === 'username' || field === 'password' || field === 'serial' ? 'monospace' : 'Cairo, sans-serif',
      color: '#000000',
      bold: true,
      align: 'center',
      text: CARD_FIELDS.find((f) => f.key === field)?.sample || '',
    },
    size,
  );
}

export function acceptableCardImage(file: { type: string; size: number }): boolean {
  return (
    ['image/png', 'image/jpeg', 'image/webp'].includes(file.type) &&
    Number.isSafeInteger(file.size) &&
    file.size > 0 &&
    file.size <= MAX_CARD_IMAGE_BYTES
  );
}

export function cardImageDimensionsAllowed(width: number, height: number): boolean {
  return (
    Number.isSafeInteger(width) &&
    Number.isSafeInteger(height) &&
    width > 0 &&
    height > 0 &&
    width <= 8192 &&
    height <= 8192 &&
    width * height <= 16000000
  );
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Compile a visual card layout + A4 print grid into a production-ready HTML template
 * using real voucher placeholders ({{username}}, {{password}}, {{profile}}, {{price}},
 * {{quota}}, {{duration}}, {{validity}}, {{serial}}, {{network}}, {{qr}}).
 */
export function compileVisualDesignToHtml(params: {
  size: CardSize;
  mode: 'username-only' | 'same' | 'different';
  fit: 'contain' | 'cover' | 'fill';
  items: CardElement[];
  backgroundDataUrl?: string | null;
  backgroundPlaceholder?: boolean;
  a4?: A4PrintSettings;
}): string {
  const { size, mode, fit, items, backgroundDataUrl, backgroundPlaceholder = false } = params;
  const a4 = params.a4 ?? DEFAULT_A4_SETTINGS;
  const visible = items.filter((e) => mode !== 'username-only' || e.field !== 'password');

  const elementsHtml = visible
    .map((item) => {
      const def = CARD_FIELDS.find((f) => f.key === item.field);
      const isLtr = item.field === 'username' || item.field === 'password' || item.field === 'serial';
      const content =
        item.field === 'custom'
          ? escapeHtml(item.text)
          : item.field === 'qr'
            ? '{{qr}}'
            : def?.token || '';
      const style = [
        'position:absolute',
        `left:${item.x}mm`,
        `top:${item.y}mm`,
        `width:${item.width}mm`,
        `height:${item.height}mm`,
        `font-size:${item.fontPt}pt`,
        `font-family:${item.fontFamily || 'Cairo, sans-serif'}`,
        `font-weight:${item.bold ? 700 : 400}`,
        `text-align:${item.align}`,
        `color:${item.color}`,
        'line-height:1.1',
        'overflow:hidden',
        'box-sizing:border-box',
      ].join(';');
      return `<div dir="${isLtr ? 'ltr' : 'rtl'}" style="${style}">${content}</div>`;
    })
    .join('\n  ');

  const bgSrc = backgroundDataUrl ? (backgroundPlaceholder ? '{{backgroundImage}}' : backgroundDataUrl) : '';
  const bgHtml = bgSrc
    ? `<img src="${bgSrc}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:${fit};pointer-events:none;" />`
    : '';

  return `<!-- Hadramout RADIUS Visual Template | A4: ${a4.columns}x${a4.rows} margin:${a4.marginMm}mm gap:${a4.gapMm}mm -->
<div class="hr-voucher-card" data-cols="${a4.columns}" data-rows="${a4.rows}" data-margin="${a4.marginMm}" data-gap="${a4.gapMm}" style="position:relative;width:${size.width}mm;height:${size.height}mm;overflow:hidden;background:#ffffff;box-sizing:border-box;page-break-inside:avoid;break-inside:avoid;border:0.2mm solid #e5e7eb;">
  ${bgHtml}
  ${elementsHtml}
</div>`;
}
