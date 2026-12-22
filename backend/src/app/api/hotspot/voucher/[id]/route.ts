import { NextResponse } from 'next/server'
import { requirePermission } from '@/server/middleware/api-auth'
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope'
import { intersectRouterScope } from '@/server/auth/tenant-scope'
import { prisma } from '@/server/db/client'
import { POST as sendVouchers } from '../send-whatsapp/route'
import { deleteVoucherSelection } from '@/server/services/voucher-deletion'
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

    const scope = intersectRouterScope(operatorScope)
    if (!scope.allowed) return NextResponse.json({ error: 'ليس لديك صلاحية حذف الكروت.' }, { status: 403 })
    const [voucher] = await deleteVoucherSelection(prisma, { id, ...scope.where })
    if (!voucher) return NextResponse.json({ error: 'الكرت غير موجود ضمن شبكاتك.' }, { status: 404 })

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

    try {
      await removeVoucherFromAllMikrotik(voucher.code, voucher.routerId)
    } catch (error) {
      console.error(`[DELETE] Failed to remove ${voucher.code} from MikroTik:`, error)
    }

    return NextResponse.json({ message: 'تم حذف الكرت بنجاح.' })
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === 'PROTECTED') return NextResponse.json({ error: (error as Error).message }, { status: 409 });
    if (code === 'CONFLICT' || code === 'P2034') return NextResponse.json({ error: 'تعذر تأكيد حذف الكرت. راجع القائمة.' }, { status: 409 })
    console.error('Delete voucher [id] error:', code)
    return NextResponse.json({ error: 'حدث خطأ داخلي في الخادم.' }, { status: 500 })
  }
}

// Older clients post a list here. Apply the same validation and network scope.
export async function POST(request: Request) {
  return sendVouchers(request)
}
