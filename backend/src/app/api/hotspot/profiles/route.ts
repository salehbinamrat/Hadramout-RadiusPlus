import { profileTerms } from '@/server/finance/distribution-terms'
import { NextResponse } from 'next/server'
import { prisma } from '@/server/db/client'
import { profileImpact, staleImpact } from '@/server/services/hotspot-profile-impact'
import { parseHotspotSpeed } from '@/lib/hotspot-speed'
import { parseProfileUsageDuration } from '@/lib/radius-quota'
import { syncProfileToRadius, syncExistingHotspotVoucherRates } from '@/server/services/radius/hotspot-sync.service'
import { syncHotspotProfileToAllLocalRouters, deleteHotspotProfileFromAllLocalRouters } from '@/server/services/mikrotik/hotspot-profile.service'
import { requirePermission } from '@/server/middleware/api-auth'
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope'

function validProfile(body: Record<string, unknown>) {
  const whole = (value: unknown, min: number, max = 2147483647) =>
    (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) &&
    Number.isSafeInteger(Number(value)) && Number(value) >= min && Number(value) <= max
  const fee = body.resellerFee === '' ? 0 : body.resellerFee ?? 0
  return typeof body.name === 'string' && !!body.name.trim() && body.name.trim().length <= 191 &&
    whole(body.costPrice, 0) && whole(fee, 0) && Number(body.costPrice) + Number(fee) <= 2147483647 &&
    whole(body.sharedUsers ?? 1, 1) && whole(body.validityValue, 1) &&
    typeof body.validityUnit === 'string' && ['MINUTES','HOURS','DAYS','MONTHS'].includes(body.validityUnit) &&
    (body.usageQuota == null || whole(body.usageQuota, 1, Number.MAX_SAFE_INTEGER)) &&
    (body.voucherTemplateId == null || typeof body.voucherTemplateId === 'string') &&
    ['isActive','agentAccess','eVoucherAccess'].every(k => body[k] === undefined || typeof body[k] === 'boolean')
}

export async function GET(request: Request) {
  try {
    const authCheck = await requirePermission('hotspot.view');
    if (!authCheck.authorized) return authCheck.response;
    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied) {
      return NextResponse.json({ error: 'ليس لديك صلاحية عرض باقات الهوتسبوت.' }, { status: 403 });
    }

    if (new URL(request.url).searchParams.get('view') === 'picker') {
      const profiles = await prisma.hotspotProfile.findMany({
        select: {
          id: true, name: true, sellingPrice: true, isActive: true, agentAccess: true,
          voucherTemplate: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
      })
      return NextResponse.json({ profiles }, { headers: { 'Cache-Control': 'private, no-store' } })
    }

    const profiles = await prisma.hotspotProfile.findMany({
      include: {
        voucherTemplate: {
          select: { id: true, name: true },
        },
      },
      orderBy: {
        createdAt: 'desc'
      }
    })

    // Convert BigInt to number for JSON serialization
    const serializedProfiles = profiles.map(profile => ({
      ...profile,
      usageQuota: profile.usageQuota ? Number(profile.usageQuota) : null,
    }))

    return NextResponse.json({ profiles: serializedProfiles })
  } catch (error) {
    console.error('Get profiles error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const authCheck = await requirePermission('hotspot.manage');
    if (!authCheck.authorized) return authCheck.response;
    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied || !operatorScope.isGlobal) {
      return NextResponse.json({ error: 'إدارة باقات الهوتسبوت العامة متاحة للمدير العام فقط لمنع التداخل بين الشبكات.' }, { status: 403 });
    }

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'بيانات الباقة غير صالحة' }, { status: 400 })
    const {
      name,
      speed: requestedSpeed,
      speedMode,
      groupProfile,
      sharedUsers,
      validityValue,
      validityUnit,
      usageQuota,
      usageDuration,
      usageDurationUnit,
      agentAccess,
      eVoucherAccess,
      voucherTemplateId,
    } = body

    const usage = parseProfileUsageDuration(usageDuration, usageDurationUnit)
    if (!usage) return NextResponse.json({ error: 'مدة الاستخدام أو وحدتها غير صالحة' }, { status: 400 })
    const speed = parseHotspotSpeed(speedMode, requestedSpeed)
    // Validation
    if (speed === null) {
      return NextResponse.json(
        { error: 'تحقق من الحقول المطلوبة وإعدادات السرعة' },
        { status: 400 }
      )
    }

    const terms = body.commissionPercent === undefined
      ? null : profileTerms(body.sellingPrice, body.commissionPercent)
    if (body.commissionPercent !== undefined && !terms) return NextResponse.json({error:'راجع سعر البيع ونسبة العمولة من صفر إلى ١٠٠ بمنزلتين عشريتين كحد أقصى.'},{status:422})
    if (!validProfile(terms ? {...body,...terms} : body)) return NextResponse.json({ error: 'راجع اسم الباقة والأسعار الصحيحة غير السالبة وعدد الأجهزة والصلاحية والحصة.' }, { status: 400 })
    const prices = terms ?? { costPrice:Number(body.costPrice), resellerFee:Number(body.resellerFee || 0),
      sellingPrice:Number(body.costPrice)+Number(body.resellerFee || 0), commissionBps:null }

    const cleanVoucherTemplateId = typeof voucherTemplateId === 'string' && voucherTemplateId.trim() ? voucherTemplateId.trim() : null;
    if (cleanVoucherTemplateId) {
      const existingTpl = await prisma.voucherTemplate.findUnique({ where: { id: cleanVoucherTemplateId, isActive: true }, select: { id: true } });
      if (!existingTpl) {
        return NextResponse.json({ error: 'قالب الكرت المحدد غير موجود. حدّث قائمة القوالب وأعد المحاولة.' }, { status: 400 });
      }
    }
    const profile = await prisma.hotspotProfile.create({
      data: {
        id: crypto.randomUUID(),
        name: name.trim(),
        ...prices,
        speed,
        groupProfile,
        sharedUsers: parseInt(sharedUsers) || 1,
        validityValue: parseInt(validityValue),
        validityUnit,
        usageQuota: usageQuota ? BigInt(usageQuota) : null,
        usageDuration: usage.duration,
        usageDurationUnit: usage.unit,
        isActive: body.isActive ?? true,
        agentAccess: agentAccess ?? true,
        eVoucherAccess: eVoucherAccess ?? true,
        voucherTemplateId: cleanVoucherTemplateId,
      },
    })

    const syncWarnings: string[] = []
    // Auto-sync to RADIUS
    try {
      const result = await syncProfileToRadius(profile.id)
      if (result.sharedGroup) syncWarnings.push('مجموعة RADIUS مشتركة؛ لم تُعدّل قيودها العامة. تحقق من إعدادات المجموعة على الراوتر.')
    } catch (syncError) {
      syncWarnings.push('تعذرت مزامنة مجموعة RADIUS')
      console.error('RADIUS sync error:', syncError)
      // Don't fail the request if sync fails
    }

    // Auto-sync to MikroTik local-only routers
    try {
      const result = await syncHotspotProfileToAllLocalRouters(profile.id, 'create')
      if (result.failed > 0) syncWarnings.push(`تعذرت مزامنة ${result.failed} راوتر`)
    } catch (syncError) {
      syncWarnings.push('تعذرت مزامنة MikroTik')
      console.error('MikroTik local sync error:', syncError)
    }

    // Serialize BigInt fields for JSON response
    const serializedProfile = {
      ...profile,
      usageQuota: profile.usageQuota ? Number(profile.usageQuota) : null,
    }

    return NextResponse.json({ profile: serializedProfile, syncWarnings }, { status: 201 })
  } catch (error: any) {
    console.error('Create profile error:', error)
    if (error.code === 'P2003') {
      return NextResponse.json({ error: 'قالب الكرت المحدد غير صالح أو غير موجود.' }, { status: 400 })
    }
    if (error.code === 'P2002') {
      return NextResponse.json({ error: 'Profile name already exists' }, { status: 400 })
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PUT(request: Request) {
  try {
    const authCheck = await requirePermission('hotspot.manage');
    if (!authCheck.authorized) return authCheck.response;
    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied || !operatorScope.isGlobal) {
      return NextResponse.json({ error: 'إدارة باقات الهوتسبوت العامة متاحة للمدير العام فقط لمنع التداخل بين الشبكات.' }, { status: 403 });
    }

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'بيانات الباقة غير صالحة' }, { status: 400 })
    const {
      id,
      name,
      speed: requestedSpeed,
      speedMode,
      groupProfile,
      sharedUsers,
      validityValue,
      validityUnit,
      usageQuota,
      usageDuration,
      usageDurationUnit,
      agentAccess,
      eVoucherAccess,
      isActive,
      voucherTemplateId,
    } = body

    if (!id) {
      return NextResponse.json({ error: 'Profile ID required' }, { status: 400 })
    }

    const terms = body.commissionPercent === undefined
      ? null : profileTerms(body.sellingPrice, body.commissionPercent)
    if (body.commissionPercent !== undefined && !terms) return NextResponse.json({error:'راجع سعر البيع ونسبة العمولة من صفر إلى ١٠٠ بمنزلتين عشريتين كحد أقصى.'},{status:422})
    if (!validProfile(terms ? {...body,...terms} : body)) return NextResponse.json({ error: 'راجع اسم الباقة والأسعار الصحيحة غير السالبة وعدد الأجهزة والصلاحية والحصة.' }, { status: 400 })
    const prices = terms ?? { costPrice:Number(body.costPrice), resellerFee:Number(body.resellerFee || 0),
      sellingPrice:Number(body.costPrice)+Number(body.resellerFee || 0), commissionBps:null }

    const usage = parseProfileUsageDuration(usageDuration, usageDurationUnit)
    if (!usage) return NextResponse.json({ error: 'مدة الاستخدام أو وحدتها غير صالحة' }, { status: 400 })
    const speed = parseHotspotSpeed(speedMode, requestedSpeed)
    if (speed === null) return NextResponse.json({ error: 'إعدادات السرعة غير صالحة؛ اختر سرعة مفتوحة أو حدد الرفع والتنزيل' }, { status: 400 })
    const previous = await prisma.hotspotProfile.findUnique({ where: { id }, select: { name: true, speed: true } })
    if (!previous) return NextResponse.json({ error: 'الباقة غير موجودة' }, { status: 404 })
    let cleanVoucherTemplateId: string | null | undefined = undefined;
    if (voucherTemplateId !== undefined) {
      cleanVoucherTemplateId = typeof voucherTemplateId === 'string' && voucherTemplateId.trim() ? voucherTemplateId.trim() : null;
      if (cleanVoucherTemplateId) {
        const existingTpl = await prisma.voucherTemplate.findUnique({ where: { id: cleanVoucherTemplateId, isActive: true }, select: { id: true } });
        if (!existingTpl) {
          return NextResponse.json({ error: 'قالب الكرت المحدد غير موجود. حدّث قائمة القوالب وأعد المحاولة.' }, { status: 400 });
        }
      }
    }
    const profile = await prisma.$transaction(async tx => {
      if (body.expectedImpact !== undefined) {
        const current = await profileImpact(tx, id)
        if (!current || current.snapshot !== body.expectedImpact) return null
      }
      // An old client must not silently revert a percentage-priced profile.
      if (!terms && (await tx.hotspotProfile.findUnique({where:{id},select:{commissionBps:true}}))?.commissionBps != null) return null
      return tx.hotspotProfile.update({
        where: { id },
        data: {
          name: name.trim(),
          ...prices,
          speed,
          groupProfile,
          sharedUsers: parseInt(sharedUsers) || 1,
          validityValue: parseInt(validityValue),
          validityUnit,
          usageQuota: usageQuota ? BigInt(usageQuota) : null,
          usageDuration: usage.duration,
          usageDurationUnit: usage.unit,
          agentAccess,
          eVoucherAccess,
          isActive,
          ...(cleanVoucherTemplateId !== undefined && {
            voucherTemplateId: cleanVoucherTemplateId,
          }),
        },
      })
    }, { isolationLevel:'Serializable', timeout:15000 })
    if (!profile) return NextResponse.json({error:staleImpact}, {status:409})

    const syncWarnings: string[] = []
    // Auto-sync to RADIUS
    try {
      const result = await syncProfileToRadius(profile.id)
      if (result.sharedGroup) syncWarnings.push('مجموعة RADIUS مشتركة؛ لم تُعدّل قيودها العامة. تحقق من إعدادات المجموعة على الراوتر.')
    } catch (syncError) {
      syncWarnings.push('تعذرت مزامنة مجموعة RADIUS')
      console.error('RADIUS sync error:', syncError)
    }

    // Repair only existing voucher rate attributes; never recreate credentials or reset expiry.
    try {
      await syncExistingHotspotVoucherRates(profile.id, previous.name)
    } catch (syncError) {
      syncWarnings.push('تعذرت مزامنة سرعة بعض الكروت؛ أعد المزامنة')
      console.error('Voucher rate sync error:', syncError)
    }
    // Auto-sync to MikroTik local-only routers
    try {
      const result = await syncHotspotProfileToAllLocalRouters(profile.id, 'update')
      if (result.failed > 0) syncWarnings.push(`تعذرت مزامنة ${result.failed} راوتر`)
    } catch (syncError) {
      syncWarnings.push('تعذرت مزامنة MikroTik')
      console.error('MikroTik local sync error:', syncError)
    }

    // Serialize BigInt fields for JSON response
    const serializedProfile = {
      ...profile,
      usageQuota: profile.usageQuota ? Number(profile.usageQuota) : null,
    }

    return NextResponse.json({ profile: serializedProfile, syncWarnings })
  } catch (error: any) {
    if (error.code === 'P2034') return NextResponse.json({error:staleImpact}, {status:409})
    console.error('Update profile error:', error)
    if (error.code === 'P2003') {
      return NextResponse.json({ error: 'قالب الكرت المحدد غير صالح أو غير موجود.' }, { status: 400 })
    }
    if (error.code === 'P2002') {
      return NextResponse.json({ error: 'Profile name already exists' }, { status: 400 })
    }
    if (error.code === 'P2025') {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 })
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const authCheck = await requirePermission('hotspot.manage');
    if (!authCheck.authorized) return authCheck.response;
    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied || !operatorScope.isGlobal) {
      return NextResponse.json({ error: 'إدارة باقات الهوتسبوت العامة متاحة للمدير العام فقط لمنع التداخل بين الشبكات.' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')

    if (!id) {
      return NextResponse.json({ error: 'Profile ID required' }, { status: 400 })
    }

    const impact = await prisma.$transaction(tx => profileImpact(tx,id), {isolationLevel:'RepeatableRead'})
    if (!impact) return NextResponse.json({error:'الباقة غير موجودة'}, {status:404})
    if (searchParams.has('expectedImpact') && impact.snapshot !== searchParams.get('expectedImpact'))
      return NextResponse.json({error:staleImpact}, {status:409})
    if (impact.orders) return NextResponse.json({ error: 'ترتبط الباقة بطلبات بيع. أوقف الإصدار بدل الحذف.' }, { status: 409 })
    if (impact.total) return NextResponse.json({ error: `ترتبط بالباقة ${impact.total} كروت. أوقف الإصدار بدل الحذف.` }, {status:400})

    // Never hold a database transaction open during RouterOS calls.
    const incomplete = () => NextResponse.json({
      error:'لم يتأكد حذف الباقة من جميع الراوترات المحلية النشطة. بقيت الباقة في النظام. راجع الاتصال ثم أعد المحاولة أو زامن الباقة لاستعادتها.',
    }, {status:409})
    try {
      const cleanup = await deleteHotspotProfileFromAllLocalRouters(id, impact.updatedAt)
      if (cleanup.failed || cleanup.success !== impact.local || cleanup.total !== impact.local) return incomplete()
    } catch {
      return incomplete()
    }
    const deleted = await prisma.$transaction(async tx => {
      const current = await profileImpact(tx, id)
      if (!current || current.snapshot !== impact.snapshot || current.total || current.orders) return false
      await tx.hotspotProfile.delete({where: { id, updatedAt:impact.updatedAt }})
      return true
    }, {isolationLevel:'Serializable',timeout:15000})
    if (!deleted) return NextResponse.json({error:staleImpact + ' راجع مزامنة الراوترات المحلية.'}, {status:409})

    return NextResponse.json({ message: 'Profile deleted successfully' })
  } catch (error: any) {
    if (['P2034','P2003'].includes(error.code)) return NextResponse.json({error:staleImpact + ' راجع مزامنة الراوترات المحلية.'}, {status:409})
    console.error('Delete profile error:', error)
    if (error.code === 'P2025') {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 })
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
