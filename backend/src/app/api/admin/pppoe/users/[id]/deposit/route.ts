import { prisma } from '@/server/db/client'
import { NextRequest, NextResponse } from 'next/server'
import { createHash } from 'node:crypto'
import { canAccessPppoeRecord } from '@/server/auth/tenant-scope'
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope'
import { requirePermission } from '@/server/middleware/api-auth'
import { z, parseBody } from '@/lib/parse-body'

const depositSchema = z.object({
  requestId: z.string().regex(/^[A-Za-z0-9_-]{22,80}$/, 'حدّث التطبيق قبل شحن الرصيد.'),
  amount: z.number().int().positive('يجب أن يكون المبلغ أكبر من 0').max(2147483647),
  paymentMethod: z.string().max(50).optional(),
  note: z.string().max(500).optional(),
})

/**
 * POST /api/admin/pppoe/users/[id]/deposit
 * Top up user balance (deposit)
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requirePermission('customers.edit')
    if (!authCheck.authorized) return authCheck.response
    const { id } = await params
    const { data, error } = await parseBody(request, depositSchema)
    if (error) return error
    const { requestId, amount, paymentMethod = 'MANUAL', note = '' } = data
    const scope = await resolveSessionOperatorScope(authCheck.session)
    const actor = authCheck.userId
    const digest = (value: string) => createHash('sha256').update(value).digest('hex')
    // The ledger's primary key is the durable receipt, independent of activity log retention.
    const key = digest(requestId)
    const receiptId = 'deposit_' + key
    const fingerprint = digest(JSON.stringify([id, actor, amount, paymentMethod, note]))
    const result = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${id} FOR UPDATE`
      const user = await tx.pppoeUser.findUnique({
        where: { id }, select: { id:true, username:true, balance:true, routerId:true, areaId:true },
      })
      if (!user || user.id !== id || !canAccessPppoeRecord(scope,user)) {
        return { error:'المشترك غير متاح ضمن نطاقك.', status:404 }
      }
      const prior = await tx.transaction.findUnique({where:{id:receiptId}})
      if (prior) {
        const saved = JSON.parse(prior.notes || '{}')
        if (prior.createdBy !== actor || prior.pppoeUserId !== id || prior.amount !== amount ||
            saved.fingerprint !== fingerprint || !Number.isInteger(saved.newBalance)) {
          return {error:'بيانات الطلب تختلف عن الإيداع المسجّل. راجع الإيصال.',status:409}
        }
        return {receiptId, replayed:true, username:user.username, previousBalance:saved.newBalance - amount,
          amount, newBalance:saved.newBalance as number}
      }
      const newBalance = user.balance + amount
      if (newBalance > 2147483647) return {error:'يتجاوز الإيداع الحد الأقصى للرصيد.',status:409}
      const category = await tx.transactionCategory.upsert({
        where:{name:'إيداع رصيد'}, update:{},
        create:{id:'cat-income-subscriber-deposit',name:'إيداع رصيد',type:'INCOME',description:'شحن رصيد المشترك'},
      })
      if (category.type !== 'INCOME' || !category.isActive) return {error:'راجع فئة إيداع الرصيد.',status:409}
      await tx.transaction.create({data:{
        id:receiptId,categoryId:category.id,amount,type:'INCOME',createdBy:actor,
        description:note || 'شحن رصيد إيداع للمشترك ' + user.username,
        reference:'DEPOSIT-' + key, pppoeUserId:id,customerLinkedAt:new Date(),
        notes:JSON.stringify({fingerprint,newBalance,paymentMethod}),
      }})
      await tx.pppoeUser.update({where:{id},data:{balance:{increment:amount}}})
      await tx.activityLog.create({data:{
        id:receiptId, userId:actor,username:authCheck.session.user?.username || actor,
        userRole:authCheck.session.user?.role,action:'CUSTOMER_DEPOSIT',module:'pppoe',
        description:'شحن رصيد المشترك',metadata:JSON.stringify({id,receiptId,amount,paymentMethod,routerId:user.routerId}),
      }})
      return {receiptId,replayed:false,username:user.username,previousBalance:user.balance,amount,newBalance}
    },{isolationLevel:'ReadCommitted'})
    if ('error' in result) return NextResponse.json({error:result.error},{status:result.status})
    return NextResponse.json({message:'تم شحن الرصيد بنجاح',data:result})
  } catch {
    return NextResponse.json({error:'تعذّر تأكيد العملية. أعد المحاولة بالطلب نفسه.'},{status:500})
  }
}

/**
 * GET /api/admin/pppoe/users/[id]/deposit
 * Get user deposit history
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requirePermission('customers.view')
    if (!authCheck.authorized) return authCheck.response
    const { id } = await params

    const scope = await resolveSessionOperatorScope(authCheck.session)
    const user = await prisma.pppoeUser.findUnique({
      where: { id },
      select: {
        id: true,
        routerId:true, areaId:true, username: true,
        name: true,
        phone: true,
        balance: true,
        autoRenewal: true,
        profile: {
          select: {
            id: true,
            name: true,
            price: true,
          }
        }
      }
    })

    if (!user || user.id !== id || !canAccessPppoeRecord(scope,user)) {
      return NextResponse.json({ error:'المشترك غير متاح ضمن نطاقك.' },{status:404})
    }
    // Old receipts had no customer FK and ended with a millisecond timestamp.
    const prefix = 'DEPOSIT-' + id + '-'
    const rows = await prisma.transaction.findMany({
      where: { type: 'INCOME', OR: [
        { pppoeUserId: id, amount: { gt: 0 }, reference: { startsWith: 'DEPOSIT-' } },
        { pppoeUserId: null, amount: { gt: 0 }, category: { name: 'إيداع رصيد' }, reference: { startsWith: prefix } },
        { pppoeUserId: id, amount: { lt: 0 }, reference: { startsWith: 'AUTO-RENEW-' } },
      ] },
      select: { id:true, amount:true, description:true, createdAt:true, reference:true, notes:true, pppoeUserId:true },
      orderBy: [{ createdAt:'desc' }, { id:'desc' }], take:50,
    })
    // Present wallet movements, not the underlying income ledger type.
    const transactions = rows.filter(row => row.pppoeUserId === id ||
      (row.reference?.startsWith(prefix) && /^\d{13}$/.test(row.reference.slice(prefix.length))))
      .map(({id, amount, description, createdAt, notes}) => {
        const renewal = amount < 0
        let paymentMethod = renewal ? 'wallet' : 'MANUAL'
        if (!renewal && notes?.startsWith('Payment Method: ')) paymentMethod = notes.slice(16)
        if (!renewal && id.startsWith('deposit_')) {
          try {
            const value = JSON.parse(notes || '{}').paymentMethod
            if (typeof value === 'string') paymentMethod = value
          } catch { /* A malformed legacy note must not hide other receipts. */ }
        }
        return { id, amount, description, createdAt, paymentMethod, status: 'SUCCESS',
          type: renewal ? 'AUTO_RENEWAL' : 'DEPOSIT' }
      })
    return NextResponse.json({
      user,
      transactions
    })

  } catch {
    console.error('[Get Deposit History Error]')
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
