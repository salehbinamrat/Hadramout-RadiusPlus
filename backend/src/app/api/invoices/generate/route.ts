import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere, canAccessPppoeRecord } from '@/server/auth/tenant-scope';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSubscriptionMonthlyPrice } from '@/server/finance/historical-pricing';
import { prisma } from '@/server/db/client';
import { nanoid } from 'nanoid';
import { createHash, randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { badRequest } from '@/lib/api-response';
import { generateInvoiceNumber } from '@/server/services/billing/invoice.service';
import { pushInvoiceCreated } from '@/server/services/notifications/push-templates.service';
import {
  companyDate,
  companyMonthRange,
  postpaidDueDate,
  prepaidDueDate,
} from '@/server/services/billing/invoice-schedule';

const allowedFields = new Set(['scope', 'userId', 'targetMonth', 'preview', 'previewToken', 'skipExisting', 'sendWa']);

const billingFields = {
  id: true, name: true, username: true, email: true, phone: true, updatedAt: true,
  status: true, areaId: true, routerId: true, subscriptionType: true, expiredAt: true,
  billingDay: true, snapshotMonthlyPrice: true, discount: true,
  profile: { select: { id: true, name: true, ppnActive: true, ppnRate: true } },
} as const;

function failure(error: string, status = 409) {
  return NextResponse.json({ success: false, error }, { status });
}

/**
 * POST /api/invoices/generate
 *
 * Body:
 *   targetMonth : 'YYYY-MM'   — billing month (used for POSTPAID due date calculation)
 *   scope       : 'all' | 'single' for legacy issuance only. Omit for quotes and their confirmation.
 *   userId?     : string       — required when scope='single'
 *   preview: true — read-only quote for one subscriber. Confirm with previewToken
 *     instead of preview. Both steps use the current permission and scope.
 *   skipExisting: boolean      — skip users that already have invoice for that month (default: true)
 *   sendWa      : boolean      — send WA notification after generating (default: false)
 *
 * Due date logic:
 *   POSTPAID  → billingDay of targetMonth (or last day of month if billingDay > days in month)
 *   PREPAID   → the expiry date itself. Only customers whose expiry falls in
 *               targetMonth (or earlier and still unbilled) get a bill; one
 *               paid through a later month is skipped as "notDue".
 *
 * Returns { generated, skipped, notDue, errors[] }
 */
export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('invoices.create');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return badRequest('بيانات الفوترة غير صالحة.');
    if (Object.keys(body).some(key => !allowedFields.has(key))) return badRequest('حقول الفوترة غير معروفة.');
    const { targetMonth, userId, skipExisting = true, sendWa = false, preview, previewToken } = body;

    if (typeof targetMonth !== 'string' || !/^\d{4}-\d{2}$/.test(targetMonth)) {
      return badRequest('يجب أن يكون الشهر بصيغة YYYY-MM');
    }
    const [year, month] = targetMonth.split('-').map(Number);
    if (month < 1 || month > 12 || year < 2000 || year > 2100) return badRequest('شهر الفاتورة غير صالح');
    // Old servers require scope and ignore preview fields. Never put a legacy
    // issuance scope on a quote, even when the requested recipient is singular.
    const quoted = preview !== undefined || previewToken !== undefined;
    if (quoted && body.scope !== undefined) return badRequest('لا تقبل معاينة المشترك نطاق إصدار آخر.');
    const scope = quoted ? 'single' : body.scope;
    if (scope !== 'single' && scope !== 'all') return badRequest('حدّد نطاق إصدار الفاتورة.');
    if (scope === 'single' && (typeof userId !== 'string' || !userId || userId.trim() !== userId || userId.length > 191)) {
      return badRequest('معرّف المشترك مطلوب عند اختيار النطاق الفردي');
    }
    if (typeof skipExisting !== 'boolean' || typeof sendWa !== 'boolean' ||
        (scope === 'all' && userId !== undefined) ||
        (quoted && (!skipExisting || sendWa)) ||
        (preview !== undefined && (preview !== true || previewToken !== undefined)) ||
        (previewToken !== undefined && (typeof previewToken !== 'string' || !/^[a-f0-9]{64}$/.test(previewToken)))) {
      return badRequest('خيارات الفوترة غير صالحة أو متعارضة.');
    }
    const operator = await resolveSessionOperatorScope(authCheck.session);
    const customerScope = buildPppoeScopeWhere(operator);
    if (!customerScope.allowed) return NextResponse.json({ error: 'لا توجد صلاحية لإصدار الفاتورة' }, { status: 403 });
    // Build user query — include BOTH POSTPAID and PREPAID
    const userWhere: Record<string, unknown> = {
      ...customerScope.where,
      status: { in: ['active', 'isolated'] },
    };
    if (scope === 'single') userWhere.id = userId;

    const users = await prisma.pppoeUser.findMany({
      where: userWhere,
      select: billingFields,
    });
    // An exact check matters with case-insensitive database collations.
    if (scope === 'single' && (users.length !== 1 || users[0].id !== userId ||
        !canAccessPppoeRecord(operator, users[0]))) {
      return failure('المشترك غير متاح للفوترة ضمن نطاقك.', 404);
    }
    if (users.length === 0) {
      return NextResponse.json({ success: true, generated: 0, skipped: 0, errors: [], message: 'لم يتم العثور على مشتركين' });
    }

    const company = preview ? null : await prisma.company.findFirst({ select: { baseUrl: true, name: true, phone: true } });
    const baseUrl = company?.baseUrl || 'http://localhost:3000';

    const { end: targetEnd } = companyMonthRange(year, month);
    const monthKey = (d: Date) => {
      const c = companyDate(d);
      return `${c.year}-${c.month}`;
    };

    // Existing bills keyed by customer + due-date month (a PREPAID catch-up
    // bill can be due before targetMonth).
    const existingInvoices = scope === 'single' || !skipExisting ? [] : await prisma.invoice.findMany({
      where: {
        userId: { in: users.map(u => u.id) },
        invoiceType: { in: ['MONTHLY', 'RENEWAL'] },
        dueDate: { lte: targetEnd },
        status: { not: 'CANCELLED' },
      },
      select: { userId: true, dueDate: true },
    });
    const billedMonths = new Set(existingInvoices.map(i => `${i.userId}:${monthKey(i.dueDate)}`));

    let generated = 0;
    let skipped = 0;
    let notDue = 0;
    const errors: { username: string; error: string }[] = [];

    for (const user of users) {
      try {
        const issuedProfile = user.profile;
        if (!issuedProfile) {
          if (quoted) return failure('لا توجد باقة مرتبطة بالمشترك.');
          errors.push({ username: user.username, error: 'الباقة غير موجودة' });
          continue;
        }

        // Determine due date based on subscription type
        const subscriptionType = user.subscriptionType;
        let dueDate: Date;
        let invoiceType: 'RENEWAL' | 'MONTHLY';

        if (subscriptionType === 'PREPAID') {
          if (!user.expiredAt) {
            if (quoted) return failure('لم يُحدّد تاريخ انتهاء الاشتراك.');
            // PREPAID without expiredAt — skip, cannot determine due date
            skipped++;
            continue;
          }
          dueDate = prepaidDueDate(new Date(user.expiredAt));
          // Paid through a later month: no bill for targetMonth.
          if (dueDate > targetEnd) {
            if (quoted) return failure('لم يحن موعد تجديد الاشتراك في هذا الشهر.');
            notDue++;
            continue;
          }
          invoiceType = 'RENEWAL';
        } else {
          dueDate = postpaidDueDate(year, month, user.billingDay);
          invoiceType = 'MONTHLY';
        }

        if (skipExisting && billedMonths.has(`${user.id}:${monthKey(dueDate)}`)) {
          skipped++;
          continue;
        }
        billedMonths.add(`${user.id}:${monthKey(dueDate)}`);

        // Calculate amount (apply user discount + PPN if enabled)
        const unitMonthlyPrice = resolveSubscriptionMonthlyPrice({ snapshotMonthlyPrice: user.snapshotMonthlyPrice });
        if (unitMonthlyPrice === null) {
          if (quoted) return failure('سعر الاشتراك غير مثبت. راجع عقد المشترك.');
          errors.push({ username: user.username, error: 'سعر الاشتراك غير مثبت. راجع عقد المشترك.' });
          continue;
        }
        const baseAmount = Math.max(0, unitMonthlyPrice - (user.discount || 0));
        let amount = baseAmount;
        let taxRate: number | null = null;
        if (issuedProfile.ppnActive && issuedProfile.ppnRate > 0) {
          taxRate = issuedProfile.ppnRate;
          amount = Math.round(baseAmount + (baseAmount * taxRate / 100));
        }

        const cycle = companyDate(dueDate);
        const cycleRange = companyMonthRange(cycle.year, cycle.month);
        const duplicate: Prisma.invoiceWhereInput = {
          userId: user.id, invoiceType: { in: ['MONTHLY', 'RENEWAL'] },
          status: { not: 'CANCELLED' }, dueDate: { gte: cycleRange.start, lte: cycleRange.end },
        };
        if (quoted) {
          if (!Number.isSafeInteger(amount) || amount < 0 || amount > 2147483647) {
            return failure('المبلغ خارج حدود الفوترة. راجع عقد المشترك.');
          }
          // This version detects an obsolete quote. Authorization is always
          // checked separately, and the server determines every billable field.
          const quote = {
            userId: user.id, username: user.username, name: user.name, profileName: issuedProfile.name,
            targetMonth, amount, dueDate: dueDate.toISOString(),
          };
          const token = createHash('sha256').update(JSON.stringify([
            operator.userId, quote, user.updatedAt, user.areaId, user.routerId, invoiceType,
            issuedProfile.id, unitMonthlyPrice, baseAmount, taxRate,
          ])).digest('hex');
          if (preview) {
            if (await prisma.invoice.findFirst({ where: duplicate, select: { id: true } })) {
              return failure('توجد فاتورة لهذه الدورة بالفعل.');
            }
            return NextResponse.json({ success: true, preview: { ...quote, token } },
              { headers: { 'Cache-Control': 'private, no-store' } });
          }
          if (token !== previewToken) return failure('تغيّرت بيانات الفاتورة. أعد المعاينة قبل الإصدار.');
        }

        const invoiceId = nanoid();
        const invoiceNumber = generateInvoiceNumber();
        const paymentToken = randomBytes(32).toString('hex');
        const paymentLink = `${baseUrl}/pay/${paymentToken}`;

        const created = await prisma.$transaction(async tx => {
          // A renewal may have arrived since the bulk preview was read.
          const [locked] = await tx.$queryRaw<{ updatedAt: Date }[]>
            `SELECT updatedAt FROM pppoe_users WHERE id = ${user.id} FOR UPDATE`;
          if (!locked || locked.updatedAt.getTime() !== user.updatedAt.getTime()) return false;
          if (quoted) {
            // Profile tax and name can change independently of pppoe_users.updatedAt.
            // Re-read the scoped recipient after both locks, before the first snapshot read.
            await tx.$queryRaw`SELECT id FROM pppoe_profiles WHERE id = ${issuedProfile.id} LOCK IN SHARE MODE`;
            const current = await tx.pppoeUser.findFirst({ where: userWhere, select: billingFields });
            if (!current || !isDeepStrictEqual(current, user)) return false;
          }
          if (skipExisting && await tx.invoice.findFirst({ where: duplicate, select: { id: true } })) return false;
          await tx.invoice.create({
            data: {
              issuedProfileId: issuedProfile.id,
              issuedProfileName: issuedProfile.name,
              issuedProfilePrice: unitMonthlyPrice,
              id: invoiceId,
              invoiceNumber,
              userId: user.id,
              amount,
              baseAmount,
              ...(taxRate !== null && { taxRate }),
              dueDate,
              status: 'PENDING',
              invoiceType,
              customerName: user.name,
              customerPhone: user.phone,
              customerEmail: user.email || null,
              customerUsername: user.username,
              paymentToken,
              paymentLink,
              createdAt: new Date(),
            },
          });
          return true;
        });
        if (!created) {
          if (quoted) return failure('سبق إصدار الفاتورة أو تغيّرت بياناتها. راجع السجل وأعد المعاينة.');
          skipped++;
          continue;
        }

        pushInvoiceCreated(user.id, { invoiceNumber, amount, dueDate, profileName: user.profile?.name });

        // Optionally send WA notification
        if (sendWa && user.phone) {
          try {
            const { sendInvoiceReminder } = await import('@/server/services/notifications/whatsapp-templates.service');
            await sendInvoiceReminder({
              phone: user.phone,
              customerName: user.name,
              customerUsername: user.username,
              invoiceNumber,
              amount,
              dueDate,
              paymentLink,
              companyName: company?.name || '',
              companyPhone: company?.phone || '',
            });
          } catch {
            // WA failure is non-fatal
          }
        }

        generated++;
      } catch {
        if (quoted) return failure('تعذّر تأكيد الفاتورة. راجع السجل قبل إعادة المحاولة.', 500);
        errors.push({ username: user.username, error: 'تعذّر إصدار الفاتورة لهذا المشترك.' });
      }
    }

    return NextResponse.json({
      success: true,
      generated,
      skipped,
      notDue,
      errors,
      message: `تم إصدار ${generated} فاتورة بنجاح وتخطي ${skipped}${notDue > 0 ? `, ${notDue} دفع مسبق لم يحن موعد استحقاقه بعد` : ''}${errors.length > 0 ? `, ${errors.length} تعذر تنفيذها` : ''}`,
    });
  } catch {
    console.error('[Generate Invoice] Unable to complete request.');
    return NextResponse.json({ success: false, error: 'تعذّر إنشاء الفاتورة' }, { status: 500 });
  }
}
