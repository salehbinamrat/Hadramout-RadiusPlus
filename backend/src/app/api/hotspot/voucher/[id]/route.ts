import { NextResponse } from 'next/server'
import { requirePermission } from '@/server/middleware/api-auth'
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope'
import { canAccessRouter, intersectRouterScope } from '@/server/auth/tenant-scope'
import { prisma } from '@/server/db/client'
import { WhatsAppService } from '@/server/services/notifications/whatsapp.service'
import { removeVoucherFromRadius } from '@/server/services/radius/hotspot-sync.service'
import { removeVoucherFromAllMikrotik } from '@/server/services/mikrotik/hotspot-voucher.service'
import { createAgentNotificationAndPush } from '@/server/services/agent-notification.service'

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requirePermission('vouchers.delete')
    if (!authCheck.authorized) return authCheck.response

    const operatorScope = await resolveSessionOperatorScope(authCheck.session)
    if (operatorScope.isDenied) {
      return NextResponse.json({ error: 'ليس لديك صلاحية حذف الكروت.' }, { status: 403 })
    }

    const { id } = await params

    const voucher = await prisma.hotspotVoucher.findUnique({
      where: { id },
      include: { profile: { select: { name: true } } },
    })

    if (!voucher) {
      return NextResponse.json({ error: 'الكرت غير موجود.' }, { status: 404 })
    }

    if (!canAccessRouter(operatorScope, voucher.routerId)) {
      return NextResponse.json(
        { error: 'ليس لديك صلاحية حذف كرت ينتمي إلى شبكة أخرى.' },
        { status: 403 },
      )
    }

    await prisma.hotspotVoucher.delete({ where: { id } })

    if (voucher.agentId) {
      try {
        await createAgentNotificationAndPush(voucher.agentId, {
          type: 'voucher_deleted',
          title: 'تم حذف الكرت',
          message: `قامت الإدارة بحذف الكرت ${voucher.code} (${voucher.profile.name}).`,
        });
      } catch (_) {
        // non-critical
      }
    }

    removeVoucherFromRadius(voucher.code).catch(error => {
      console.error('Failed to remove from RADIUS:', error)
    })

    try {
      await removeVoucherFromAllMikrotik(voucher.code, voucher.routerId)
    } catch (error) {
      console.error(`[DELETE] Failed to remove ${voucher.code} from MikroTik:`, error)
    }

    return NextResponse.json({ message: 'تم حذف الكرت بنجاح.' })
  } catch (error) {
    console.error('Delete voucher [id] error:', error)
    return NextResponse.json({ error: 'حدث خطأ داخلي في الخادم.' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const authCheck = await requirePermission('whatsapp.send')
    if (!authCheck.authorized) return authCheck.response

    const operatorScope = await resolveSessionOperatorScope(authCheck.session)
    if (operatorScope.isDenied) {
      return NextResponse.json({ error: 'ليس لديك صلاحية إرسال الكروت.' }, { status: 403 })
    }

    const { phone, vouchers } = await request.json()

    if (!vouchers || !Array.isArray(vouchers) || vouchers.length === 0) {
      return NextResponse.json({ error: 'لم يتم تحديد أي كروت للإرسال.' }, { status: 400 })
    }

    if (!phone) {
      return NextResponse.json({ error: 'رقم الهاتف مطلوب.' }, { status: 400 })
    }

    // Verify all requested voucher codes fall within the operator's authorized router scope
    if (!operatorScope.isGlobal) {
      const scopeCheck = intersectRouterScope(operatorScope, null, 'routerId')
      if (!scopeCheck.allowed) {
        return NextResponse.json({ error: 'ليس لديك صلاحية إرسال كروت هذه الشبكة.' }, { status: 403 })
      }
      const codes = vouchers
        .map((v: any) => (typeof v?.code === 'string' ? v.code.trim() : ''))
        .filter(Boolean)
      if (codes.length > 0) {
        const authorizedCount = await prisma.hotspotVoucher.count({
          where: {
            ...(scopeCheck.where as Record<string, unknown>),
            code: { in: codes },
          },
        })
        if (authorizedCount !== codes.length) {
          return NextResponse.json(
            { error: 'تحتوي القائمة على كروت خارج نطاق الشبكات المصرح لك بها.' },
            { status: 403 },
          )
        }
      }
    }

    const company = await prisma.company.findFirst()
    const companyName = company?.name || 'حضرموت رايدوس'
    const companyPhone = company?.phone || ''

    let message = '🎟️ *كروت إنترنت الهوتسبوت*\n\n'
    message += `مرحباً! إليك بيانات كروت الإنترنت الخاصة بك:\n\n`
    message += `━━━━━━━━━━━━━━━━━━\n\n`

    vouchers.forEach((v: any, idx: number) => {
      const priceNum = Number(v.price || 0)
      message += `*كرت رقم ${idx + 1}*\n`
      message += `🔑 الرمز: *${v.code}*\n`
      message += `📦 الباقة: ${v.profileName}\n`
      message += `💰 السعر: ${priceNum.toLocaleString('en-US')} ر.ي\n`
      message += `⏳ الصلاحية: ${v.validity}\n\n`
    })

    message += `━━━━━━━━━━━━━━━━━━\n\n`
    message += `📌 *طريقة الاستخدام:*\n`
    message += `1. اتصل بشبكة الواي فاي\n`
    message += `2. افتح المتصفح لتظهر صفحة تسجيل الدخول\n`
    message += `3. أدخل رمز الكرت واضغط تسجيل الدخول\n\n`
    message += `⚠️ *ملاحظات هامة:*\n`
    message += `• يبدأ احتساب صلاحية الكرت عند أول تسجيل دخول\n`
    message += `• يرجى الاحتفاظ برمز الكرت في مكان آمن\n\n`
    if (companyPhone) {
      message += `📞 للدعم الفني: ${companyPhone}\n\n`
    }
    message += `شكراً لاستخدامك ${companyName}`

    await WhatsAppService.sendMessage({
      phone,
      message
    })

    return NextResponse.json({
      success: true,
      message: 'تم إرسال الكروت عبر واتساب بنجاح.'
    })
  } catch (error) {
    console.error('Send WhatsApp error:', error)
    return NextResponse.json(
      { error: 'حدث خطأ داخلي في الخادم.' },
      { status: 500 }
    )
  }
}
