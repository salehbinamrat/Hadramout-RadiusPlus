import { NextResponse } from 'next/server'
import { requirePermission } from '@/server/middleware/api-auth'
import { prisma } from '@/server/db/client'
import { WhatsAppService } from '@/server/services/notifications/whatsapp.service'
import { parseVoucherWhatsAppInput } from '@/lib/voucher-whatsapp-input'

export async function POST(request: Request) {
  try {
    const authCheck = await requirePermission('whatsapp.send')
    if (!authCheck.authorized) return authCheck.response
    const body: unknown = await request.json().catch(() => null)
    const input = parseVoucherWhatsAppInput(body)
    if (!input) {
      return NextResponse.json({ error: 'أدخل رقمًا دوليًا صحيح الصيغة وبيانات كروت صالحة (حتى 1000 كرت).' }, { status: 400 })
    }
    const { phone, vouchers } = input

    const company = await prisma.company.findFirst()
    const companyName = company?.name || 'حضرموت رايدوس'
    const companyPhone = company?.phone || ''

    let message = '🎟️ *كروت إنترنت Hotspot*\n\n'
    message += `مرحبًا! إليك كروت الإنترنت الخاصة بك:\n\n`
    message += `━━━━━━━━━━━━━━━━━━\n\n`
    
    vouchers.forEach((v, idx) => {
      message += `*الكرت ${idx + 1}*\n`
      message += `🔑 الرمز: *${v.code}*\n`
      message += `📦 الباقة: ${v.profileName}\n`
      message += `💰 السعر: ${v.price.toLocaleString('en-US')}\n`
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
      international: true
    })

    return NextResponse.json({
      success: true,
      message: 'WhatsApp sent successfully'
    })
  } catch (error) {
    console.error('Send WhatsApp error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
