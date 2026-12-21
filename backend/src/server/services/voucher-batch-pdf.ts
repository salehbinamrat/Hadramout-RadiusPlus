import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { prisma } from '@/server/db/client';
import type { OperatorScope } from '@/server/auth/tenant-scope';
import { formatQuotaBytes } from '@/lib/radius-quota';
import { designImageFromDataUrl, parseCardDesign } from '@/lib/voucher-design-file';
import { resolveVoucherPrintPassword } from '@/lib/voucher-print-policy';
import { readPrintStock } from './voucher-print-stock';
import { voucherInputError } from './voucher-deletion';

const mm = 72 / 25.4;
const units: Record<string, string> = { MINUTES: 'دقيقة', HOURS: 'ساعة', DAYS: 'يوم', MONTHS: 'شهر' };
const interval = (n: number, u: string) => n ? n + ' ' + (units[u] || u) : 'غير محدود';
const changed = () => voucherInputError('الدفعة غير مكتملة أو تغيّرت حالة كروتها. راجع المخزون قبل الطباعة.', 'CONFLICT');

function drawQr(doc: PDFKit.PDFDocument, value: string, x: number, y: number, w: number, h: number) {
  const matrix = QRCode.create(value, { errorCorrectionLevel: 'M' }).modules;
  const side = Math.min(w, h);
  const step = side / (matrix.size + 8);
  x += (w - side) / 2;
  y += (h - side) / 2;
  doc.rect(x, y, side, side).fill('#ffffff');
  for (let r = 0; r < matrix.size; r++) {
    for (let c = 0; c < matrix.size; c++) {
      if (!matrix.get(r, c)) continue;
      const start = c;
      while (c + 1 < matrix.size && matrix.get(r, c + 1)) c++;
      doc.rect(x + (4 + start) * step, y + (4 + r) * step, (c - start + 1) * step, step);
    }
  }
  doc.fill('#000000');
}

export async function createBatchPdf(scope: OperatorScope, body: Record<string, unknown> | null) {
  const { batchCode, totalQuantity, profileId, templateId } = body ?? {};
  if (typeof batchCode !== 'string' || !/^BATCH-[a-f0-9]{24}$/.test(batchCode) ||
      typeof profileId !== 'string' || !profileId.trim() || profileId === 'all' || profileId.length > 191 ||
      typeof totalQuantity !== 'number' || !Number.isInteger(totalQuantity) || totalQuantity < 1 || totalQuantity > 25000 ||
      (templateId != null && (typeof templateId !== 'string' || !templateId.trim() || templateId.length > 191))) {
    throw voucherInputError('بيانات الدفعة غير صالحة.');
  }
  const stock = () => readPrintStock({ batchCode, profileId }, scope, null);
  const first = await stock();
  if (first.rows.length !== totalQuantity || first.stockVersions.size !== totalQuantity ||
      first.rows.some(v => v.batchCode !== batchCode || v.profileId !== profileId)) throw changed();
  const batch = await prisma.voucherIssueBatch.findUnique({ where: { batchCode } });
  if (!batch || batch.total !== totalQuantity || batch.issued !== batch.total) throw changed();
  if (batch.printCount && body?.reprint !== true) {
    throw voucherInputError('سبق تجهيز الدفعة. استخدم إعادة الإخراج لنفس الكروت بعد مراجعة النسخ السابقة.', 'CONFLICT');
  }
  const snapshot = JSON.parse(batch.profileSnapshot);
  if (snapshot.transferred) throw voucherInputError('نُقلت كروت من الدفعة. استخدم الطباعة حسب الباقة الحالية من قائمة المخزون.');
  const profile = await prisma.hotspotProfile.findUniqueOrThrow({ where: { id: profileId } });
  const selected = templateId ?? profile.voucherTemplateId;
  const original = templateId === '@original';
  const template = original
    ? batch.printDesignId ? await prisma.voucherPrintDesign.findUnique({ where: { id: batch.printDesignId } }) : null
    : selected
    ? await prisma.voucherTemplate.findUnique({ where: { id: selected } })
    : await prisma.voucherTemplate.findFirst({ where: { isDefault: true, isActive: true }, orderBy: { id: 'asc' } });
  if (!template || ('isActive' in template && !template.isActive) || !template.backgroundImage || !template.visualConfig) {
    throw voucherInputError('اختر قالب صورة نشطًا أو اربط الباقة بقالب من المصمم المرئي.');
  }
  const a4 = (template.visualConfig as Record<string, unknown>).a4 || {};
  const routerId = first.rows[0].routerId;
  const router = routerId && await prisma.router.findUnique({ where: { id: routerId }, select: { name: true } });
  const network = (router && router.name) || (await prisma.company.findFirst({ select: { name: true } }))?.name || 'حضرموت راديوس';
  // Administrative PDF jobs have no authenticated agent to disclose.
  const common = { agentContact: '', network, profile: snapshot.name, validity: interval(snapshot.validity[0], snapshot.validity[1]),
    quota: formatQuotaBytes(snapshot.usage[0] ? BigInt(snapshot.usage[0]) : null),
    duration: interval(snapshot.usage[1], snapshot.usage[2]) };
  const { bytes, design } = await renderCardPdf(first.rows.map((voucher, index) => ({
    voucher, template, common, serial: batchCode + '-' + String(index + 1).padStart(4, '0'),
  })), 'a4');
  const last = await stock();
  if (last.rows.length !== totalQuantity ||
      first.rows.some(v => first.stockVersions.get(v.code) !== last.stockVersions.get(v.code))) throw changed();
  const visualConfig = JSON.parse(JSON.stringify({ size: design.size, items: design.items, mode: design.mode, fit: design.fit, a4 })) as Prisma.InputJsonObject;
  const backgroundImage = template.backgroundImage;
  const designId = createHash('sha256').update(JSON.stringify([template.name, visualConfig])).update(backgroundImage).digest('hex');
  await prisma.$transaction(async tx => {
    if (!batch.printDesignId) await tx.voucherPrintDesign.upsert({
      where: { id: designId }, update: {},
      create: { id: designId, name: template.name, backgroundImage, visualConfig },
    });
    const claimed = await tx.voucherIssueBatch.updateMany({
      where: { batchCode, printCount: batch.printCount, issued: totalQuantity, total: totalQuantity },
      data: { printDesignId: batch.printDesignId ?? designId, printCount: { increment: 1 }, lastPdfAt: new Date() },
    });
    if (claimed.count !== 1) throw changed();
    await tx.activityLog.create({data: {
      userId: scope.userId, username: scope.username || scope.userId, userRole: scope.role,
      module: 'voucher', action: batch.printCount ? 'VOUCHER_PDF_REPRINT' : 'VOUCHER_PDF',
      description: 'تجهيز ملف كروت', metadata: JSON.stringify({ batchCode, designId, totalQuantity, attempt: batch.printCount + 1 }),
    }});
  }, {timeout: 20000});
  return bytes;
}

type PdfCard = {
  template: { id: string; visualConfig: unknown; backgroundImage: string | null };
  voucher: { code: string; voucherType: string; password: string | null; snapshotSellingPrice: number | null };
  serial: string;
  common: { agentContact: string; network: string; profile: string; validity: string; quota: string; duration: string };
};

async function prepareLayout(doc: PDFKit.PDFDocument, template: PdfCard['template'], paper: string) {
  if (!template.visualConfig) throw voucherInputError('اختر قالبًا من المصمم المرئي لملف PDF أو اطبع قالب HTML مباشرة.');
  const config = template.visualConfig as Record<string, unknown>;
  let design;
  try {
    const { size, items, mode, fit } = config;
    design = parseCardDesign({ version: 1, name: 'PDF', size, items, mode, fit,
      background: designImageFromDataUrl(template.backgroundImage) });
  } catch { throw voucherInputError('راجع مواضع العناصر وصورة الخلفية في المصمم ثم احفظ القالب.'); }
  const fields = new Set(design.items.map(i => i.field));
  if (!fields.has('username')) {
    throw voucherInputError('أضف رقم الكرت وكلمة المرور المستقلة عند الحاجة إلى القالب.');
  }
  const { width, height } = design.size;
  const a4 = (config.a4 || {}) as Record<string, number>;
  const roll = paper === '58' || paper === '80';
  const pageWidth = roll ? Number(paper) : 210;
  const scale = roll ? Math.min(1, (pageWidth - 4) / width) : 1;
  const pageHeight = roll ? height * scale + 4 : 297;
  const gap = roll ? 0 : a4.gapMm ?? 3;
  const margin = roll ? 2 / scale : a4.marginMm ?? 6;
  const cols = roll ? 1 : Math.min(a4.columns ?? 3, Math.floor((210 - 2 * margin + gap) / (width + gap)));
  const rows = roll ? 1 : Math.min(a4.rows ?? 7, Math.floor((297 - 2 * margin + gap) / (height + gap)));
  if (![cols, rows].every(n => Number.isInteger(n) && n > 0) ||
      ![gap, margin].every(n => Number.isFinite(n) && n >= 0)) throw voucherInputError('راجع أبعاد الكرت وهوامش A4.');
  const image = design.background && await sharp(Buffer.from(design.background.base64, 'base64'), { limitInputPixels: 16000000 })
    .rotate().resize(Math.round(width * 12), Math.round(height * 12), { fit: design.fit, background: '#fff' })
    .flatten({ background: '#fff' }).png().toBuffer();
  const bg = image && (doc as unknown as { openImage(data: Buffer): Buffer }).openImage(image);
  return { design, fields, cols, rows, width, height, gap, margin, bg, pageWidth, pageHeight, scale };
}

/** Share each template image across pages. Preserve selection order and start
 * a new sheet when the dimensions or template change. No issuance or settlement. */
export async function renderCardPdf(cards: PdfCard[], paper: string) {
  if (!cards.length) throw changed();
  let firstDesign: ReturnType<typeof parseCardDesign>;
  const font = await readFile('public/fonts/Cairo-Regular.ttf').catch(() => readFile('backend/public/fonts/Cairo-Regular.ttf'));
  const doc = new PDFDocument({ autoFirstPage: false, margin: 0 });
  doc.registerFont('Arabic', font);
  const chunks: Buffer[] = [];
  let bytes = 0;
  doc.on('data', (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes <= 96 * 1024 * 1024) chunks.push(chunk);
  });
  const complete = new Promise<void>((resolve, reject) => {
    doc.on('end', resolve);
    doc.on('error', reject);
  });
  try {
    const cache = new Map<string, Awaited<ReturnType<typeof prepareLayout>>>();
    let previous = '', pageIndex = 0;
    for (const [index, { voucher: v, serial, template, common }] of cards.entries()) {
      let layout = cache.get(template.id);
      if (!layout) {
        layout = await prepareLayout(doc, template, paper);
        cache.set(template.id, layout);
      }
      const { design, fields, cols, rows, width, height, gap, margin, bg, pageWidth, pageHeight, scale } = layout;
      if (previous !== template.id) {
        previous = template.id;
        pageIndex = 0;
      }
      if (index % 100 === 0) await yieldTurn();
      if (bytes > 96 * 1024 * 1024) throw voucherInputError('حجم الملف كبير. استخدم الطباعة المجزأة.');
      const pos = pageIndex++ % (cols * rows);
      if (!pos) doc.addPage({ size: [pageWidth * mm, pageHeight * mm], margin: 0 });
      doc.save().scale(scale);
      const x0 = ((pageWidth / scale - cols * width - (cols - 1) * gap) / 2 + (cols - 1 - pos % cols) * (width + gap)) * mm;
      const y0 = (margin + Math.floor(pos / cols) * (height + gap)) * mm;
      if (bg) doc.image(bg, x0, y0, { width: width * mm, height: height * mm });
      const pass = resolveVoucherPrintPassword(v.voucherType, v.code, v.password);
      if (!pass.valid) throw changed();
      if (pass.mode === 'different' && !fields.has('password')) throw voucherInputError('أضف كلمة المرور المستقلة إلى القالب.');
      const values = { ...common, username: v.code, password: pass.passwordDisplay,
        serial, price: String(v.snapshotSellingPrice ?? 'غير مثبت') };
      for (const item of design.items) {
        const x = x0 + item.x * mm, y = y0 + item.y * mm, w = item.width * mm, h = item.height * mm;
        if (item.field === 'qr') {
          drawQr(doc, pass.mode === 'username_only' ? v.code : v.code + ':' + pass.passwordDisplay, x, y, w, h);
          continue;
        }
        const text = item.field === 'custom' ? item.text : values[item.field];
        if (!text) continue;
        const latin = /^[ -~]+$/.test(text);
        const family = item.fontFamily === 'monospace' ? 'Courier' : 'Helvetica';
        doc.font(latin ? family + (item.bold ? '-Bold' : '') : 'Arabic').fontSize(item.fontPt);
        const scale = Math.min(1, w / doc.widthOfString(text), h / doc.currentLineHeight());
        doc.fontSize(item.fontPt * scale);
        const offset = (w - doc.widthOfString(text)) * (item.align === 'center' ? .5 : item.align === 'right' ? 1 : 0);
        doc.save().rect(x, y, w, h).clip().fillColor(item.color)
          .text(text, x + offset, y + (h - doc.currentLineHeight()) / 2, { lineBreak: false }).restore();
      }
      doc.restore();
    }
    firstDesign = cache.get(cards[0].template.id)!.design;
  } finally {
    doc.end();
    await complete;
  }
  if (bytes > 96 * 1024 * 1024) throw voucherInputError('حجم الملف كبير. استخدم الطباعة المجزأة.');
  return { bytes: Buffer.concat(chunks), design: firstDesign };
}
