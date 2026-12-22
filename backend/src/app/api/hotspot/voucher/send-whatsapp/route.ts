import { NextResponse } from 'next/server'
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope'
import { intersectRouterScope } from '@/server/auth/tenant-scope'
import { checkPermission, requirePermission } from '@/server/middleware/api-auth'
import { prisma } from '@/server/db/client'
import { WhatsAppService } from '@/server/services/notifications/whatsapp.service'
import { parseVoucherWhatsAppInput } from '@/lib/voucher-whatsapp-input'

export async function POST(request: Request) {
  try {
    const authCheck = await requirePermission('whatsapp.send')
    if (!authCheck.authorized) return authCheck.response
    const view = await checkPermission(authCheck.userId, 'vouchers.view')
    if (!view.authorized) return view.response
    const scope = intersectRouterScope(await resolveSessionOperatorScope(authCheck.session))
    const denied = () => NextResponse.json({ error: 'تأكد من إتاحة جميع الكروت ضمن الشبكات المصرّح بها.' }, { status: 403 })
    if (!scope.allowed) return denied()
    const body: unknown = await request.json().catch(() => null)
    const input = parseVoucherWhatsAppInput(body)
    if (!input) {
      return NextResponse.json({ error: 'أدخل رقمًا دوليًا صحيح الصيغة وبيانات كروت صالحة (حتى 1000 كرت).' }, { status: 400 })
    }
    const { phone } = input
    const codes = input.vouchers.map(item => item.code)
    if (new Set(codes).size !== codes.length) {
      return NextResponse.json({ error: 'تتضمن القائمة كروتًا مكررة.' }, { status: 400 })
    }
    // Only the recipient and selection come from the client. Preserve issue-time pricing.
    const rows = await prisma.hotspotVoucher.findMany({
      where: { ...scope.where, code: { in: codes }, pausedAt: null, cancelledAt: null, status: { not: 'EXPIRED' } },
      select: {
        code: true, snapshotSellingPrice: true, expiresAt: true,
        profile: { select: { name: true, validityValue: true, validityUnit: true } },
      },
    })
    const byCode = new Map(rows.map(row => [row.code, row]))
    const units: Record<string, string> = { MINUTES: 'دقيقة', HOURS: 'ساعة', DAYS: 'يوم', MONTHS: 'شهر' }
    const now = new Date()
    const vouchers = []
    for (const code of codes) {
      const row = byCode.get(code)
      if (!row || (row.expiresAt && row.expiresAt <= now)) return denied()
      const { name, validityValue, validityUnit } = row.profile
      vouchers.push({ code, profileName: name, price: row.snapshotSellingPrice,
        validity: String(validityValue) + ' ' + (units[validityUnit] ?? validityUnit) })
    }

    const company = await prisma.company.findFirst({ select: { name: true, phone: true } })
    const companyName = company?.name || 'حضرموت راديوس'
    const companyPhone = company?.phone || ''

    let message = '🎟️ *كروت إنترنت Hotspot*\n\n'
    message += `مرحبًا! إليك كروت الإنترنت الخاصة بك:\n\n`
    message += `━━━━━━━━━━━━━━━━━━\n\n`
    
    vouchers.forEach((v, idx) => {
      message += `*الكرت ${idx + 1}*\n`
      message += `🔑 الرمز: *${v.code}*\n`
      message += `📦 الباقة: ${v.profileName}\n`
      message += `💰 السعر: ${v.price == null ? 'غير مسجل' : v.price.toLocaleString('en-US')}\n`
      message += `⏳ مدة الصلاحية: ${v.validity}\n\n`
    })

    message += `━━━━━━━━━━━━━━━━━━\n\n`
    message += `📌 *طريقة الاستخدام:*\n`
    message += `1. اتصل بشبكة WiFi\n`
    message += `2. افتح المتصفح لتظهر صفحة تسجيل الدخول\n`
    message += `3. أدخل رمز الكرت\n`
    message += `4. اضغط تسجيل الدخول واستمتع بالإنترنت!\n\n`
    message += `⚠️ *مهم:*\n`
    message += `• يُفعّل الكرت بعد أول تسجيل دخول\n`
    message += `• احتفظ برمز الكرت بأمان\n`
    message += `• تُحسب مدة الصلاحية منذ أول تسجيل دخول\n\n`
    message += `📞 للمساعدة تواصل مع: ${companyPhone}\n\n`
    message += `شكرًا لك! 🙏\n${companyName}`

    await WhatsAppService.sendMessage({
      phone,
      message,
      sensitive: true,
      international: true
    })

    return NextResponse.json({
      success: true,
      message: 'WhatsApp sent successfully'
    })
  } catch {
    return NextResponse.json(
      { error: 'تعذّر إرسال الكروت. راجع حالة مزوّد واتساب قبل إعادة المحاولة.' },
      { status: 500 }
    )
  }
}
