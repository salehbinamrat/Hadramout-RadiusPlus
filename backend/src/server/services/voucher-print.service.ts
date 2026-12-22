import 'server-only';
import { designDigest } from '../../lib/print-sheet';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { renderVoucherTemplate, getPrintableHtml } from '@/lib/utils/templateRenderer';
import QRCode from 'qrcode';
import {
  assertPrintHtmlBudget,
  buildVisualA4PrintStyle,
  visualA4Layout,
  chooseVoucherTemplate,
  createVoucherBackgroundRegistry,
  escapeHtml,
  estimatePrintHtmlBytes,
  fillVisualVoucher,
  inspectRasterDataUrlDimensions,
  resolveVoucherPrintPassword,
  safeVoucherBackgroundDataUrl,
} from '@/lib/voucher-print-policy';
import { formatQuotaBytes } from '@/lib/radius-quota';
import { intersectRouterScope, type OperatorScope } from '@/server/auth/tenant-scope';


// Embedded once per document. Thermal rendering and mobile PDF conversion can run offline.
let fontCss:Promise<string>|undefined;
async function localPrintFont() {
  return fontCss ??= (async()=>{
    try {
      const font = await readFile(path.join(process.cwd(), 'public/fonts/Cairo-Regular.ttf'))
        .catch(() => readFile(path.join(process.cwd(), 'backend/public/fonts/Cairo-Regular.ttf')));
      return `<style>@font-face{font-family:Cairo;src:url(data:font/ttf;base64,${font.toString('base64')}) format('truetype');font-display:block}body{font-family:Cairo,Arial,sans-serif}</style>`;
    } catch {
      return '';
    }
  })();
}

/** Server-side print rendering, scoped to the caller's agent ID when present. */
export async function printVoucherHtml(
  body: any,
  agentId?: string,
  operatorScope?: OperatorScope | null,
  jobSlice?: { routerId: string | null; startOffset: number; jobId: string; part: number; totalParts: number; copy: number; designVersion?:string; pdf?: boolean },
  track?: (templates: { id: string; version: string }[]) => Promise<string>,
) {
  try {
    const codes: string[] = Array.isArray(body.codes)
      ? [...new Set<string>(body.codes.filter((c: unknown): c is string => typeof c === 'string' && c.length > 0 && c.length <= 255))]
      : [];
    const paper: string = ['a4', '58', '80'].includes(body.paper) ? body.paper : 'a4';
    if (!codes.length || codes.length > 500) {
      return NextResponse.json({ error: 'اختر من 1 إلى 500 كرت للطباعة في الطلب الواحد' }, { status: 400 });
    }

    // Only the persisted job supplies the requested router and serial offset.
    const scopeCheck = operatorScope
      ? intersectRouterScope(operatorScope, jobSlice?.routerId, 'routerId')
      : { allowed: true, where: {} };
    if (!scopeCheck.allowed) {
      return NextResponse.json({ error: 'ليس لديك صلاحية طباعة هذه الكروت' }, { status: 403 });
    }

    const vouchers = await prisma.hotspotVoucher.findMany({
      where: { pausedAt: null, code: { in: codes }, ...(agentId ? { agentId } : {}), ...(scopeCheck.where as Record<string, unknown>) },
      select: {
        code: true, password: true, voucherType: true, updatedAt: true, batchCode: true, snapshotSellingPrice: true,
        profile: { select: {
          name: true, voucherTemplateId: true, usageQuota: true, usageDuration: true,
          usageDurationUnit: true, validityUnit: true, validityValue: true,
        } },
        router: { select: { name: true, shortname: true } },
      },
    });
    if (vouchers.length !== codes.length) {
      return NextResponse.json({ error: 'لم يتم العثور على الكروت المطلوبة' }, { status: 404 });
    }

    const order = new Map(codes.map((c, i) => [c, i]));
    vouchers.sort((a, b) => (order.get(a.code) ?? 0) - (order.get(b.code) ?? 0));

    // Agent print jobs prefer the approved profile template over a manual fallback.
    const explicit = body.templateId ? await prisma.voucherTemplate.findFirst({
      where: { id: String(body.templateId), isActive: true },
    }) : null;
    if (body.templateId && !explicit) {
      return NextResponse.json({ error: 'القالب المحدد غير متاح' }, { status: 404 });
    }
    // Avoid materialising a multi-megabyte background for every card in the Prisma result.
    const ids = explicit && !agentId ? [] :
      [...new Set(vouchers.flatMap(v => v.profile.voucherTemplateId ? [v.profile.voucherTemplateId] : []))];
    if (ids.length > 16) return NextResponse.json({ error: 'قسّم الكروت حسب القالب أو اختر قالبًا موحدًا للجزء.' }, { status: 413 });
    const linked = new Map((ids.length ? await prisma.voucherTemplate.findMany({
      where: { id: { in: ids }, isActive: true },
    }) : []).map(t => [t.id, t]));
    const profileTemplate = (v: typeof vouchers[number]) => linked.get(v.profile.voucherTemplateId ?? '') ?? null;
    const fallback = explicit || vouchers.every(profileTemplate) ? null : (await prisma.voucherTemplate.findFirst({
      where: { isActive: true, isDefault: true }, orderBy: { id: 'asc' },
    })) ?? (await prisma.voucherTemplate.findFirst({ where: { isActive: true }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] }));
    const company = await prisma.company.findFirst({ select: { name: true } });
    const issuer = agentId && vouchers.some(v=>profileTemplate(v)?.htmlTemplate.includes('{{agentContact}}') ||
      explicit?.htmlTemplate.includes('{{agentContact}}') || fallback?.htmlTemplate.includes('{{agentContact}}'))
      ? await prisma.agent.findFirst({
      where:{id:agentId,isActive:true,printContact:true},select:{name:true,phone:true},
    }) : null;
    const unitAr: Record<string, string> = { MINUTES: 'دقيقة', HOURS: 'ساعة', DAYS: 'يوم', MONTHS: 'شهر' };
    const usedTemplates = new Map<string, { id: string; name: string }>();
    const resolved = vouchers.map((v, idx) => {
      const own = profileTemplate(v);
      const template = agentId && own?.isActive ? own : chooseVoucherTemplate(explicit, own, fallback);
      const cred = resolveVoucherPrintPassword(v.voucherType, v.code, v.password);
      return { v, idx, template, cred };
    });
    if (resolved.some((item) => !item.template)) {
      return NextResponse.json({ error: 'لا يوجد قالب نشط لإحدى الباقات' }, { status: 404 });
    }
    const invalidCred = resolved.find((item) => !item.cred.valid);
    if (invalidCred) {
      return NextResponse.json(
        { error: `الكرت ${invalidCred.v.code} بياناته لا تتطابق مع نمط الدخول — تعذرت الطباعة لمنع طباعة بيانات خاطئة.` },
        { status: 409 },
      );
    }

    if (jobSlice && jobSlice.designVersion!==designDigest(resolved.map(item=>item.template!))) {
      return NextResponse.json({error:'تغيّر قالب الطباعة أو لم تُحفظ نسخته. راجع التصميم وجهّز مهمة جديدة للمتبقي.'},{status:409});
    }

    if (jobSlice?.pdf) {
      const { renderCardPdf } = await import('./voucher-batch-pdf');
      const pdf = await renderCardPdf(resolved.map(({ v, idx, template }) => ({
        template: template!, voucher: v, serial: (v.batchCode || 'HR') + '-' + String(jobSlice.startOffset + idx + 1).padStart(4, '0'),
        common: {
          agentContact: '', network: v.router?.name || company?.name || 'حضرموت راديوس', profile: v.profile.name,
          quota: formatQuotaBytes(v.profile.usageQuota),
          duration: v.profile.usageDuration ? v.profile.usageDuration + ' ' + (unitAr[v.profile.usageDurationUnit] || v.profile.usageDurationUnit) : 'غير محدود',
          validity: v.profile.validityValue + ' ' + (unitAr[v.profile.validityUnit] || v.profile.validityUnit),
        },
      })), paper);
      return new NextResponse(new Uint8Array(pdf.bytes), { headers: {
        'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store',
        'Content-Disposition': 'attachment; filename="vouchers-' + jobSlice.jobId + '-part-' + jobSlice.part + '.pdf"',
      } });
    }

    // Validate & deduplicate unique raster backgrounds once per print document.
    const bgRegistry = createVoucherBackgroundRegistry();
    const templateBgClass = new Map<string, string | null>();
    for (const item of resolved) {
      const tpl = item.template!;
      usedTemplates.set(tpl.id, { id: tpl.id, name: tpl.name });
      if (!templateBgClass.has(tpl.id)) {
        const rawBg = tpl.backgroundImage;
        if (typeof rawBg === 'string' && rawBg.length > 0) {
          const safeBg = safeVoucherBackgroundDataUrl(rawBg);
          if (safeBg) {
            const dim = inspectRasterDataUrlDimensions(safeBg);
            if (!dim.ok) {
              return NextResponse.json(
                { error: `صورة خلفية القالب "${tpl.name}" غير صالحة أو تتجاوز الأبعاد المسموحة للطباعة.` },
                { status: 400 },
              );
            }
            templateBgClass.set(tpl.id, bgRegistry.register(safeBg));
          } else {
            templateBgClass.set(tpl.id, null);
          }
        } else {
          templateBgClass.set(tpl.id, null);
        }
      }
    }

    // Pre-assembly memory budget check: reject oversized jobs BEFORE generating QR codes or allocating full HTML.
    const utf8Len = (str: string) => (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(str).byteLength : str.length * 2);
    const uniqueBackgroundBytes = utf8Len(bgRegistry.buildStyleTag());
    const maxTemplateHtmlBytes = resolved.reduce(
      (max, item) => Math.max(max, utf8Len(item.template!.htmlTemplate)),
      0,
    );
    const includeQr = resolved.some((item) => item.template!.htmlTemplate.includes('{{qr}}'));
    const preBudget = estimatePrintHtmlBytes({
      voucherCount: resolved.length,
      uniqueBackgroundBytes,
      maxTemplateHtmlBytes,
      includeQr,
    });
    if (!preBudget.ok) {
      return NextResponse.json(
        { error: 'حجم دفعة الطباعة التقديري يتجاوز الحد الآمن للذاكرة (24 ميجابايت). يرجى تقليل عدد الكروت في الدفعة الواحدة أو تصغير صورة الخلفية.' },
        { status: 413 },
      );
    }

    // Bounded parallel rendering (20 per batch) accelerates local QR generation without unbounded memory.
    const QR_BATCH_SIZE = 20;
    const parts: string[] = new Array(resolved.length);
    for (let offset = 0; offset < resolved.length; offset += QR_BATCH_SIZE) {
      const slice = resolved.slice(offset, offset + QR_BATCH_SIZE);
      const renderedSlice = await Promise.all(slice.map(async ({ v, idx, template: tpl, cred }) => {
        const template = tpl!;
        const networkName = v.router?.name || company?.name || 'حضرموت راديوس';
        const isUserOnly = cred.mode === 'username_only';
        const passwordDisplay = cred.passwordDisplay;
        if (template.htmlTemplate.includes('class="hr-voucher-card"')) {
          const serial = String((jobSlice?.startOffset ?? 0) + idx + 1).padStart(4, '0');
          const copyTag = jobSlice && jobSlice.copy > 1 ? `-R${jobSlice.copy}` : '';
          const qrData = isUserOnly ? v.code : `${v.code}:${passwordDisplay}`;
          // Local QR generation; credentials never leave this server.
          const qrImage = template.htmlTemplate.includes('{{qr}}')
            ? `<img src="${await QRCode.toDataURL(qrData, { width: 240, margin: 4, errorCorrectionLevel: 'M' })}" alt="QR" style="display:block;width:100%;height:100%;object-fit:contain;" />` : '';
          return fillVisualVoucher(template.htmlTemplate, {
            username: v.code, password: passwordDisplay, profile: v.profile.name,
            price: v.snapshotSellingPrice == null ? 'غير مثبت' : String(v.snapshotSellingPrice), quota: formatQuotaBytes(v.profile.usageQuota),
            duration: v.profile.usageDuration ? `${v.profile.usageDuration} ${unitAr[v.profile.usageDurationUnit] || v.profile.usageDurationUnit}` : 'غير محدود',
            validity: `${v.profile.validityValue} ${unitAr[v.profile.validityUnit] || v.profile.validityUnit}`,
            serial: `${v.batchCode || 'HR'}-${serial}${copyTag}`, network: networkName,
            agentContact: issuer ? [issuer.name,issuer.phone].join(' · ') : '',
          }, qrImage, template.backgroundImage, {
            backgroundClassName: templateBgClass.get(template.id) ?? null,
          });
        }
        return renderVoucherTemplate(template.htmlTemplate, [{
          code: escapeHtml(v.code), secret: escapeHtml(passwordDisplay), total: v.snapshotSellingPrice ?? null,
          profile: { name: escapeHtml(v.profile.name), validityValue: v.profile.validityValue,
            validityUnit: v.profile.validityUnit, usageQuota: v.profile.usageQuota == null ? null : Number(v.profile.usageQuota),
            usageDuration: v.profile.usageDuration ?? undefined },
          router: v.router ? { name: escapeHtml(v.router.name), shortname: escapeHtml((v.router as { shortname?: string }).shortname || '') } : undefined,
        }], { currencyCode: 'YER', companyName: escapeHtml(networkName) });
      }));
      for (let i = 0; i < renderedSlice.length; i++) {
        parts[offset + i] = renderedSlice[i];
      }
    }
    const primary = resolved[0].template!;
    const layout = paper === 'a4' && usedTemplates.size === 1
      ? visualA4Layout(primary.visualConfig, primary.htmlTemplate) : null;
    const perPage = layout && layout.rows * layout.columns;
    // Older browsers fragment long CSS grids at a different row count than the designer.
    const rendered = perPage && parts.length > perPage
      ? parts.map((part, i) => i && i % perPage === 0
        ? '</div><div class="voucher-container">' + part : part).join('\n')
      : parts.join('\n');
    const sharedBgStyle = bgRegistry.buildStyleTag();

    let html = getPrintableHtml(rendered).replace('<head>', `<head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">${await localPrintFont()}${sharedBgStyle ? `\n${sharedBgStyle}` : ''}`);
    if (paper === 'a4') {
      const primaryTemplate = resolved[0]?.template;
      const a4Style = primaryTemplate
        ? buildVisualA4PrintStyle((primaryTemplate as { visualConfig?: unknown }).visualConfig, primaryTemplate.htmlTemplate)
        : '';
      if (a4Style) {
        html = html.replace('</head>', `${a4Style}
</head>`);
      }
    } else {
      const mm = paper === '58' ? 58 : 80;
      html = html.replace(
        '</head>',
        `<style>
  @page { size: auto; margin: 0; }
  html, body { width: ${mm}mm !important; height: auto !important; margin: 0 !important; padding: 0 !important; }
  .voucher-container { display: block !important; min-height: 0 !important; width: ${mm}mm !important; }
  .voucher-container > .hr-voucher-card { margin-inline: auto !important; break-inside: avoid; }
  .voucher-container > *:not(:last-child) { page-break-after: always; break-after: page; }
  .voucher-container > *:last-child { page-break-after: auto; break-after: auto; }
</style>
</head>`,
      );
    }

    if (jobSlice) {
      const { jobId, part, totalParts, copy } = jobSlice;
      const label = escapeHtml(`${jobId} · الجزء ${part} من ${totalParts} · النسخة ${copy}`);
      html = html.replace('<title>طباعة الكروت</title>', `<title>${label}</title>`);
    }
    const budget = assertPrintHtmlBudget(html);
    if (!budget.ok) {
      return NextResponse.json(
        { error: 'حجم صفحة الطباعة تجاوز الحد الآمن (24 ميجابايت). يرجى تقسيم الطباعة إلى دفعات أصغر أو ضغط صورة الخلفية.' },
        { status: 413 },
      );
    }

    const recordAttempt = async () => {
      if (!track) return {};
      const versions = new Map(resolved.map(({ template }) => [template!.id, template!.updatedAt]));
      const attemptId = await track([...versions].map(([id, date]) => ({ id, version: date.toISOString() })));
      return { attemptId };
    };
    // Keep one copy of the embedded font and backgrounds. Each raster operation
    // receives one complete card, including legacy templates with multiple roots.
    const sharePrepared=!!agentId && body.output==='share-pdf';
    if (!jobSlice && (body.output === 'thermal-raster' || sharePrepared) && paper !== 'a4') {
      const start = html.lastIndexOf(rendered);
      if (start < 0 || parts.some(part => !part.trim())) {
        return NextResponse.json({ error: 'تعذّر تجهيز بطاقات الطباعة الحرارية.' }, { status: 409 });
      }
      return NextResponse.json({
        success: true, count: parts.length, paper, ...(sharePrepared && {sharePrepared}), ...await recordAttempt(),
        prefix: html.slice(0, start), parts, suffix: html.slice(start + rendered.length),
        times: vouchers.map(v => v.updatedAt.getTime()),
      }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    return NextResponse.json({
      success: true, ...await recordAttempt(),
      html,
      ...(!jobSlice && body.confirmBeforePrint === true ? { times: vouchers.map(v => v.updatedAt.getTime()) } : {}),
      template: usedTemplates.size === 1 ? [...usedTemplates.values()][0] : null,
      templates: [...usedTemplates.values()],
      count: vouchers.length,
      printRun: jobSlice,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'VALIDATION') {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('تعذر تجهيز الكروت للطباعة');
    return NextResponse.json({ error: 'تعذر تجهيز صفحة الطباعة' }, { status: 500 });
  }
}
