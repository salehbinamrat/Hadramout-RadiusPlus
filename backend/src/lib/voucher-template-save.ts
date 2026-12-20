import { Prisma, type PrismaClient } from '@prisma/client';
import { designImageFromDataUrl, MAX_IMAGE_BYTES } from './voucher-design-file';
import { inspectRasterDataUrlDimensions } from './voucher-print-policy';

export class VoucherTemplateSaveError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const invalid = (message: string): never => { throw new VoucherTemplateSaveError(400, 'INVALID_TEMPLATE', message); };
const tooLarge = (): never => { throw new VoucherTemplateSaveError(413, 'TEMPLATE_TOO_LARGE', 'حجم القالب يتجاوز سعة التخزين الحالية. قلّل حجم صورة الخلفية ثم أعد المحاولة.'); };

function validateVisualConfigBounds(visualConfig: Record<string, unknown>) {
  if (visualConfig.size !== undefined) {
    const s = visualConfig.size as Record<string, unknown>;
    if (!s || typeof s !== 'object' || Array.isArray(s)) return invalid('أبعاد الكرت في إعدادات القالب غير صالحة.');
    if (typeof s.width !== 'number' || !Number.isFinite(s.width) || s.width < 20 || s.width > 210) {
      return invalid('عرض الكرت يجب أن يكون بين 20 و210 ملم.');
    }
    if (typeof s.height !== 'number' || !Number.isFinite(s.height) || s.height < 10 || s.height > 297) {
      return invalid('ارتفاع الكرت يجب أن يكون بين 10 و297 ملم.');
    }
  }
  if (visualConfig.a4 !== undefined) {
    const a4 = visualConfig.a4 as Record<string, unknown>;
    if (!a4 || typeof a4 !== 'object' || Array.isArray(a4)) return invalid('إعدادات طباعة A4 غير صالحة.');
    if (typeof a4.columns !== 'number' || !Number.isInteger(a4.columns) || a4.columns < 1 || a4.columns > 12) {
      return invalid('عدد الأعمدة في صفحة A4 يجب أن يكون بين 1 و12.');
    }
    if (typeof a4.rows !== 'number' || !Number.isInteger(a4.rows) || a4.rows < 1 || a4.rows > 30) {
      return invalid('عدد الصفوف في صفحة A4 يجب أن يكون بين 1 و30.');
    }
    if (typeof a4.marginMm !== 'number' || !Number.isFinite(a4.marginMm) || a4.marginMm < 0 || a4.marginMm > 30) {
      return invalid('هامش صفحة A4 يجب أن يكون بين 0 و30 ملم.');
    }
    if (typeof a4.gapMm !== 'number' || !Number.isFinite(a4.gapMm) || a4.gapMm < 0 || a4.gapMm > 20) {
      return invalid('المسافة بين الكروت يجب أن تكون بين 0 و20 ملم.');
    }
  }
}

export function parseTemplateSave(raw: unknown, creating: boolean) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid('بيانات القالب غير صالحة.');
  const body = raw as Record<string, unknown>;
  const {name, htmlTemplate, visualConfig, backgroundImage, isDefault, isActive, profileIds, expectedUpdatedAt} = body;
  if ((creating || name !== undefined) && (typeof name !== 'string' || !name.trim() || name.trim().length > 191)) return invalid('أدخل اسم قالب صالحاً (حتى 191 حرفاً).');
  if ((creating || htmlTemplate !== undefined) && (typeof htmlTemplate !== 'string' || !htmlTemplate.trim())) return invalid('محتوى القالب مطلوب.');
  // MariaDB TEXT is limited to 65535 bytes, not characters. Do not silently truncate.
  if (typeof htmlTemplate === 'string' && Buffer.byteLength(htmlTemplate, 'utf8') > 65535) return tooLarge();
  if (visualConfig !== undefined && visualConfig !== null) {
    if (typeof visualConfig !== 'object' || Array.isArray(visualConfig)) return invalid('إعدادات تصميم القالب غير صالحة.');
    validateVisualConfigBounds(visualConfig as Record<string, unknown>);
  }
  if (backgroundImage !== undefined && backgroundImage !== null) {
    if (typeof backgroundImage !== 'string') return invalid('صورة الخلفية غير صالحة.');
    if (backgroundImage.length > 0) {
      const maxDataUrlBytes = Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 64;
      if (Buffer.byteLength(backgroundImage, 'utf8') > maxDataUrlBytes) {
        throw new VoucherTemplateSaveError(413, 'TEMPLATE_TOO_LARGE', 'حجم صورة الخلفية يتجاوز الحد الأقصى المسموح به (5 MB).');
      }
      try {
        designImageFromDataUrl(backgroundImage);
      } catch {
        return invalid('صورة الخلفية غير صالحة؛ يُسمح فقط بصور PNG أو JPEG أو WebP صحيحة.');
      }
      const dims = inspectRasterDataUrlDimensions(backgroundImage);
      if (!dims.ok) {
        if (dims.reason === 'PIXEL_BOMB_EXCEEDED') {
          return invalid('أبعاد صورة الخلفية تتجاوز الحد الأقصى المسموح به للطباعة (4096×4096 بكسل). قلّل دقة الصورة ثم أعد المحاولة.');
        }
        return invalid('تعذر قراءة أبعاد صورة الخلفية؛ تأكد من سلامة ملف الصورة (PNG أو JPEG أو WebP).');
      }
    }
  }
  if (isDefault !== undefined && typeof isDefault !== 'boolean') return invalid('إعداد القالب الافتراضي غير صالح.');
  if (isActive !== undefined && typeof isActive !== 'boolean') return invalid('حالة القالب غير صالحة.');
  let expectedUpdatedAtMs: number | undefined;
  if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== null && expectedUpdatedAt !== '') {
    const parsedMs =
      typeof expectedUpdatedAt === 'number'
        ? expectedUpdatedAt
        : typeof expectedUpdatedAt === 'string'
          ? Date.parse(expectedUpdatedAt)
          : Number.NaN;
    if (!Number.isFinite(parsedMs)) {
      return invalid('طابع التحديث المتوقع للقالب غير صالح.');
    }
    expectedUpdatedAtMs = parsedMs;
  }
  let ids: string[] | undefined;
  if (profileIds !== undefined) {
    if (!Array.isArray(profileIds) || profileIds.some(id => typeof id !== 'string' || !id.trim())) return invalid('معرّفات الباقات غير صالحة.');
    ids = [...new Set((profileIds as string[]).map(id => id.trim()))];
  }
  return {
    data: {
      ...(typeof name === 'string' && {name: name.trim()}),
      ...(typeof htmlTemplate === 'string' && {htmlTemplate}),
      ...(visualConfig !== undefined && {visualConfig: visualConfig === null ? Prisma.DbNull : visualConfig as Prisma.InputJsonValue}),
      ...(backgroundImage !== undefined && {backgroundImage: backgroundImage === '' ? null : (backgroundImage as string | null)}),
      ...(typeof isDefault === 'boolean' && {isDefault}),
      ...(typeof isActive === 'boolean' && {isActive}),
    },
    ids,
    expectedUpdatedAtMs,
  };
}

export async function saveVoucherTemplate(db: Pick<PrismaClient, '$transaction'>, raw: unknown, id?: string) {
  const {data, ids, expectedUpdatedAtMs} = parseTemplateSave(raw, id === undefined);
  return db.$transaction(async tx => {
    if (id !== undefined) {
      const existing = await tx.voucherTemplate.findUnique({
        where: { id },
        select: { id: true, updatedAt: true },
      });
      if (!existing) {
        throw new VoucherTemplateSaveError(404, 'TEMPLATE_NOT_FOUND', 'القالب غير موجود.');
      }
      if (
        expectedUpdatedAtMs !== undefined &&
        existing.updatedAt instanceof Date &&
        Math.abs(existing.updatedAt.getTime() - expectedUpdatedAtMs) > 1000
      ) {
        throw new VoucherTemplateSaveError(
          409,
          'TEMPLATE_CONCURRENT_MODIFICATION',
          'تم تعديل هذا القالب من جلسة أخرى قبل حفظك. حدّث الصفحة لعرض أحدث نسخة ثم أعد المحاولة.'
        );
      }
    }
    if (ids && ids.length && await tx.hotspotProfile.count({where:{id:{in:ids}}}) !== ids.length) {
      throw new VoucherTemplateSaveError(400, 'INVALID_PROFILES', 'إحدى الباقات المحددة غير موجودة. حدّث القائمة وأعد المحاولة.');
    }
    if (data.isDefault) await tx.voucherTemplate.updateMany({
      where:{isDefault:true, ...(id !== undefined && {id:{not:id}})}, data:{isDefault:false},
    });
    const template = id === undefined
      ? await tx.voucherTemplate.create({data:{...data,id:crypto.randomUUID(),name:data.name!,htmlTemplate:data.htmlTemplate!}})
      : await tx.voucherTemplate.update({where:{id},data});
    if (ids !== undefined) {
      if (id !== undefined) await tx.hotspotProfile.updateMany({where:{voucherTemplateId:template.id,id:{notIn:ids}},data:{voucherTemplateId:null}});
      if (ids.length) {
        const linked = await tx.hotspotProfile.updateMany({where:{id:{in:ids}},data:{voucherTemplateId:template.id}});
        if (linked.count !== ids.length) throw new VoucherTemplateSaveError(409, 'PROFILE_LINK_CONFLICT', 'تغيرت الباقات أثناء الحفظ. أعد المحاولة.');
      }
    }
    return tx.voucherTemplate.findUniqueOrThrow({where:{id:template.id},include:{profiles:{select:{id:true,name:true}}}});
  }, {isolationLevel: Prisma.TransactionIsolationLevel.Serializable});
}

export function voucherTemplateSaveFailure(error: unknown) {
  if (error instanceof VoucherTemplateSaveError) return {status:error.status,code:error.code,error:error.message};
  if (error instanceof SyntaxError) return {status:400,code:'INVALID_JSON',error:'بيانات الطلب غير صالحة.'};
  const errObj = typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : null;
  const code = errObj && 'code' in errObj ? errObj.code : undefined;
  const errno = errObj && 'errno' in errObj ? errObj.errno : undefined;
  const rawMessage = errObj && typeof errObj.message === 'string' ? errObj.message : '';
  if (
    errno === 1153 ||
    code === 'ER_NET_PACKET_TOO_LARGE' ||
    /max_allowed_packet|ER_NET_PACKET_TOO_LARGE/i.test(rawMessage)
  ) {
    return {status:413,code:'TEMPLATE_TOO_LARGE',error:'حجم بيانات القالب أو صورة الخلفية يتجاوز حد حزمة قاعدة البيانات (max_allowed_packet). قلّل حجم الصورة أو ارفع حد MariaDB.'};
  }
  if (code === 'P2021' || code === 'P2022') return {status:503,code:'TEMPLATE_SCHEMA_MISMATCH',error:'مخطط قاعدة البيانات غير متوافق مع إصدار مصمم الكروت. يلزم فحص الخادم والترقية الآمنة.'};
  if (code === 'P2000') return {status:413,code:'TEMPLATE_TOO_LARGE',error:'إحدى قيم القالب تتجاوز سعة التخزين. راجع حجم الصورة واسم القالب.'};
  if (code === 'P2003') return {status:400,code:'INVALID_PROFILES',error:'تعذر ربط القالب بإحدى الباقات المحددة؛ حدّث قائمة الباقات وأعد المحاولة.'};
  if (code === 'P2025') return {status:404,code:'TEMPLATE_NOT_FOUND',error:'القالب غير موجود.'};
  if (code === 'P2034' || code === 'P2002') return {status:409,code:'TEMPLATE_CONFLICT',error:'حدث تعارض أثناء الحفظ. حدّث القائمة ثم أعد المحاولة.'};
  if (code === 'P1001' || code === 'P1002' || code === 'P1008' || code === 'P1017') {
    return {status:503,code:'TEMPLATE_DB_UNAVAILABLE',error:'تعذر الاتصال بقاعدة البيانات أثناء حفظ القالب. تحقق من خدمة MariaDB ثم أعد المحاولة.'};
  }
  return {status:500,code:'TEMPLATE_SAVE_FAILED',error:'تعذر حفظ القالب على الخادم. راجع سجل الخادم للتشخيص.'};
}
