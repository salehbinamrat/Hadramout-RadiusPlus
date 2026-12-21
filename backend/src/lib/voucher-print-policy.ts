/** Pure print rules shared with regression tests. No network or filesystem access. */
export const MAX_PRINT_HTML_BYTES = 24 * 1024 * 1024; // 24 MiB response guard
export const MAX_RASTER_DIMENSION = 4096;
export const MAX_RASTER_PIXELS = 16_000_000;

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function chooseVoucherTemplate<T extends { isActive: boolean }>(explicit: T | null, linked: T | null, fallback: T | null): T | null {
  return [explicit, linked, fallback].find(item => item?.isActive) ?? null;
}

const SAFE_RASTER_DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export function safeVoucherBackgroundDataUrl(value?: string | null): string {
  return typeof value === 'string' && SAFE_RASTER_DATA_URL.test(value) ? value : '';
}

function utf8ByteLength(value: string): number {
  if (typeof Buffer !== 'undefined' && typeof Buffer.byteLength === 'function') {
    return Buffer.byteLength(value, 'utf8');
  }
  let bytes = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64Bytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(b64, 'base64');
  }
  const clean = b64.replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let pos = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_ALPHABET.indexOf(clean[i]);
    const c1 = B64_ALPHABET.indexOf(clean[i + 1]);
    const c2 = i + 2 < clean.length ? B64_ALPHABET.indexOf(clean[i + 2]) : -1;
    const c3 = i + 3 < clean.length ? B64_ALPHABET.indexOf(clean[i + 3]) : -1;
    out[pos++] = (c0 << 2) | (c1 >> 4);
    if (c2 >= 0) out[pos++] = ((c1 & 0x0f) << 4) | (c2 >> 2);
    if (c3 >= 0) out[pos++] = ((c2 & 0x03) << 6) | c3;
  }
  return out;
}

function readU16BE(buf: Uint8Array, offset: number): number {
  return (buf[offset] << 8) | buf[offset + 1];
}

function readU16LE(buf: Uint8Array, offset: number): number {
  return buf[offset] | (buf[offset + 1] << 8);
}

function readU32BE(buf: Uint8Array, offset: number): number {
  return ((buf[offset] << 24) | (buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3]) >>> 0;
}

function readU32LE(buf: Uint8Array, offset: number): number {
  return (buf[offset] | (buf[offset + 1] << 8) | (buf[offset + 2] << 16) | (buf[offset + 3] << 24)) >>> 0;
}

function asciiAt(buf: Uint8Array, start: number, len: number): string {
  let out = '';
  for (let i = 0; i < len; i++) out += String.fromCharCode(buf[start + i]);
  return out;
}

export interface RasterDimensionsResult {
  ok: boolean;
  width?: number;
  height?: number;
  format?: 'png' | 'jpeg' | 'webp';
  reason?: string;
}

/**
 * Pure header-only raster dimension validator (PNG IHDR, JPEG SOF, WebP VP8/VP8L/VP8X)
 * to block pixel-bomb templates before print rendering.
 */
export function inspectRasterDataUrlDimensions(
  dataUrl: string,
  maxDimension = MAX_RASTER_DIMENSION,
  maxPixels = MAX_RASTER_PIXELS,
): RasterDimensionsResult {
  const safe = safeVoucherBackgroundDataUrl(dataUrl);
  if (!safe) return { ok: false, reason: 'INVALID_DATA_URL' };

  const match = /^data:image\/(png|jpeg|webp);base64,(.+)$/.exec(safe);
  if (!match) return { ok: false, reason: 'INVALID_DATA_URL' };
  const format = match[1] as 'png' | 'jpeg' | 'webp';
  const buf = decodeBase64Bytes(match[2]);

  let width = 0;
  let height = 0;

  if (format === 'png') {
    if (buf.length < 24 || readU32BE(buf, 0) !== 0x89504e47 || asciiAt(buf, 12, 4) !== 'IHDR') {
      return { ok: false, reason: 'CORRUPT_PNG_HEADER' };
    }
    width = readU32BE(buf, 16);
    height = readU32BE(buf, 20);
  } else if (format === 'jpeg') {
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
      return { ok: false, reason: 'CORRUPT_JPEG_HEADER' };
    }
    let offset = 2;
    while (offset + 4 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      while (offset < buf.length && buf[offset] === 0xff) offset++;
      if (offset >= buf.length) break;
      const marker = buf[offset++];
      if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
      if (offset + 2 > buf.length) break;
      const segLen = readU16BE(buf, offset);
      if (segLen < 2 || offset + segLen > buf.length) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && segLen >= 7) {
        height = readU16BE(buf, offset + 3);
        width = readU16BE(buf, offset + 5);
        break;
      }
      offset += segLen;
    }
    if (!width || !height) return { ok: false, reason: 'CORRUPT_JPEG_HEADER' };
  } else if (format === 'webp') {
    if (buf.length < 30 || asciiAt(buf, 0, 4) !== 'RIFF' || asciiAt(buf, 8, 4) !== 'WEBP') {
      return { ok: false, reason: 'CORRUPT_WEBP_HEADER' };
    }
    const chunk = asciiAt(buf, 12, 4);
    if (chunk === 'VP8X' && buf.length >= 30) {
      width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    } else if (chunk === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      width = readU16LE(buf, 26) & 0x3fff;
      height = readU16LE(buf, 28) & 0x3fff;
    } else if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
      const bits = readU32LE(buf, 21);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
    } else {
      return { ok: false, reason: 'CORRUPT_WEBP_HEADER' };
    }
  }

  if (width <= 0 || height <= 0) return { ok: false, reason: 'ZERO_DIMENSIONS' };
  if (width > maxDimension || height > maxDimension || width * height > maxPixels) {
    return { ok: false, width, height, format, reason: 'PIXEL_BOMB_EXCEEDED' };
  }
  return { ok: true, width, height, format };
}

export type VoucherPrintLoginMode = 'username_only' | 'same' | 'different';

export interface ResolvedVoucherPrintCredential {
  mode: VoucherPrintLoginMode;
  passwordDisplay: string;
  valid: boolean;
}

/**
 * Resolves the printable password for a voucher without ever fabricating a password
 * in `different` mode when the stored password is missing.
 */
export function resolveVoucherPrintPassword(
  voucherType?: string | null,
  code?: string | null,
  password?: string | null,
): ResolvedVoucherPrintCredential {
  const normalized = String(voucherType || 'same').trim().toLowerCase();
  if (normalized === 'username_only' || normalized === 'username-only') {
    return { mode: 'username_only', passwordDisplay: '', valid: true };
  }
  if (normalized === 'different' || normalized === 'user_pass' || normalized === 'different_password') {
    const cleanPass = typeof password === 'string' ? password.trim() : '';
    if (!cleanPass || password === code) {
      return { mode: 'different', passwordDisplay: '', valid: false };
    }
    return { mode: 'different', passwordDisplay: password as string, valid: true };
  }
  const cleanCode = typeof code === 'string' ? code : '';
  const cleanPass = typeof password === 'string' && password.trim().length > 0 ? password : cleanCode;
  return { mode: 'same', passwordDisplay: cleanCode, valid: !!cleanCode && cleanPass === cleanCode };
}

export interface VoucherBackgroundRegistry {
  register(dataUrl?: string | null): string | null;
  buildStyleTag(): string;
  size(): number;
}

/**
 * Deduplicates shared raster data URLs across up to 500 vouchers into a single
 * `<style>` block so each unique background is embedded once per print document.
 */
export function createVoucherBackgroundRegistry(): VoucherBackgroundRegistry {
  const map = new Map<string, string>();
  return {
    register(dataUrl?: string | null): string | null {
      const safe = safeVoucherBackgroundDataUrl(dataUrl);
      if (!safe) return null;
      let className = map.get(safe);
      if (!className) {
        className = `hr-bg-${map.size}`;
        map.set(safe, className);
      }
      return className;
    },
    buildStyleTag(): string {
      if (map.size === 0) return '';
      const rules: string[] = [
        '.hr-bg-layer{position:absolute;inset:0;width:100%;height:100%;background-position:center;background-repeat:no-repeat;pointer-events:none;-webkit-print-color-adjust:exact;print-color-adjust:exact;}',
      ];
      for (const [dataUrl, className] of map.entries()) {
        rules.push(`.${className}{background-image:url("${dataUrl}");}`);
      }
      return `<style>${rules.join('')}</style>`;
    },
    size(): number {
      return map.size;
    },
  };
}

export function assertPrintHtmlBudget(html: string, maxBytes = MAX_PRINT_HTML_BYTES): { ok: boolean; bytes: number; maxBytes: number } {
  const bytes = utf8ByteLength(html);
  return { ok: bytes <= maxBytes, bytes, maxBytes };
}

export interface FillVisualVoucherOptions {
  backgroundClassName?: string | null;
}

export function fillVisualVoucher(
  template: string,
  fields: Record<string, string>,
  localQrHtml: string,
  backgroundImageDataUrl?: string | null,
  options?: FillVisualVoucherOptions,
): string {
  const bgClass = options?.backgroundClassName && /^[a-z0-9_-]+$/i.test(options.backgroundClassName)
    ? options.backgroundClassName
    : '';

  // The registry validated this background once, even for a 500-card sheet.
  const safeBg = bgClass ? '' : safeVoucherBackgroundDataUrl(backgroundImageDataUrl);
  // Old saved templates contain a guide border on the editor's outer wrapper.
  template = template.replace(/(<div class="hr-voucher-card"[^>]*?)border:0\.2mm solid #e5e7eb;/i, '$1');
  let prepared: string;
  if (!safeBg && !bgClass) {
    // Avoid broken <img src="" /> boxes when backgroundImage is absent or invalid.
    prepared = template.replace(/<img\b[^>]*\bsrc=(["'])\{\{backgroundImage\}\}\1[^>]*\/?>/gi, '');
  } else if (bgClass) {
    // Replace repeated <img src="{{backgroundImage}}" .../> with a lightweight CSS-backed layer.
    prepared = template.replace(
      /<img\b([^>]*)\bsrc=(["'])\{\{backgroundImage\}\}\2([^>]*)\/?>/gi,
      (_full, before: string, _q: string, after: string) => {
        const attrs = `${before} ${after}`;
        const fitMatch = /object-fit\s*:\s*(cover|contain|fill)/i.exec(attrs);
        const fit = fitMatch ? fitMatch[1].toLowerCase() : 'cover';
        const bgSize = fit === 'fill' ? '100% 100%' : fit;
        return `<div class="hr-bg-layer ${bgClass}" aria-hidden="true" style="background-size:${bgSize};"></div>`;
      },
    );
  } else {
    prepared = template;
  }

  // Single pass avoids treating voucher data as a second template expression.
  return prepared.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    if (key === 'qr') return localQrHtml;
    if (key === 'backgroundImage') return bgClass ? `var(--${bgClass})` : safeBg;
    return Object.hasOwn(fields, key) ? escapeHtml(fields[key]) : match;
  });
}

/**
 * Estimates total UTF-8 output bytes BEFORE rendering all voucher cards or assembling the final HTML,
 * allowing oversized print requests to fail fast with HTTP 413 before allocating heap.
 */
export function estimatePrintHtmlBytes(params: {
  voucherCount: number;
  uniqueBackgroundBytes: number;
  maxTemplateHtmlBytes: number;
  includeQr: boolean;
}): { ok: boolean; estimatedBytes: number; maxBytes: number } {
  const perCardQrOverhead = params.includeQr ? 4096 : 0;
  const perCardBytes = Math.max(512, params.maxTemplateHtmlBytes) + perCardQrOverhead + 512;
  const estimatedBytes =
    params.uniqueBackgroundBytes +
    params.voucherCount * perCardBytes +
    16 * 1024; // document shell + shared CSS
  return {
    ok: estimatedBytes <= MAX_PRINT_HTML_BYTES,
    estimatedBytes,
    maxBytes: MAX_PRINT_HTML_BYTES,
  };
}

export interface VisualA4LayoutSettings {
  columns: number;
  rows: number;
  marginMm: number;
  gapMm: number;
}

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

/**
 * Extracts saved A4 grid layout settings from `visualConfig.a4` or `data-cols`/`data-margin`/`data-gap`
 * attributes on visual templates so actual A4 print output matches the Visual Editor preview.
 * Returns empty string for legacy non-visual templates.
 */
export function visualA4Layout(visualConfig: unknown, htmlTemplate: string): VisualA4LayoutSettings | null {
  const isVisual = htmlTemplate.includes('class="hr-voucher-card"');
  const vcObj = visualConfig && typeof visualConfig === 'object' && !Array.isArray(visualConfig)
    ? (visualConfig as Record<string, unknown>)
    : null;
  const a4Obj = vcObj && vcObj.a4 && typeof vcObj.a4 === 'object' && !Array.isArray(vcObj.a4)
    ? (vcObj.a4 as Record<string, unknown>)
    : null;

  if (!isVisual && !a4Obj) return null;

  const attrNum = (name: string): number | undefined => {
    const m = new RegExp(`data-${name}=["']([0-9]+(?:\\.[0-9]+)?)["']`, 'i').exec(htmlTemplate);
    return m ? Number(m[1]) : undefined;
  };

  let columns = Math.round(clampFinite(a4Obj?.columns ?? attrNum('cols'), 1, 12, 3));
  const marginMm = clampFinite(a4Obj?.marginMm ?? attrNum('margin'), 0, 25, 6);
  const gapMm = clampFinite(a4Obj?.gapMm ?? attrNum('gap'), 0, 15, 3);

  let rows = Math.round(clampFinite(a4Obj?.rows ?? attrNum('rows'), 1, 30, 7));
  const size = vcObj?.size as { width?: number; height?: number } | undefined;
  if (size?.width && size.width > 0) {
    columns = Math.min(columns, Math.max(1, Math.floor((210 - 2 * marginMm + gapMm) / (size.width + gapMm))));
  }
  if (size?.height && size.height > 0) {
    rows = Math.min(rows, Math.max(1, Math.floor((297 - 2 * marginMm + gapMm) / (size.height + gapMm))));
  }
  return { columns, rows, marginMm, gapMm };
}

export function buildVisualA4PrintStyle(visualConfig: unknown, htmlTemplate: string): string {
  const grid = visualA4Layout(visualConfig, htmlTemplate);
  if (!grid) return '';
  const { columns, marginMm, gapMm } = grid;
  return `<style data-hr-a4-grid="1">
  @page { size: A4; margin: ${marginMm}mm; }
  html, body { width: auto !important; height: auto !important; margin: 0 !important; padding: 0 !important; }
  .voucher-container {
    display: grid !important;
    grid-template-columns: repeat(${columns}, max-content) !important;
    gap: ${gapMm}mm !important;
    justify-content: center !important;
    align-content: start !important;
    min-height: 0 !important;
  }
  .voucher-container + .voucher-container { page-break-before: always; break-before: page; }
  .voucher-container > .hr-voucher-card {
    break-inside: avoid;
    page-break-inside: avoid;
    margin: 0 !important;
  }
</style>`;
}
