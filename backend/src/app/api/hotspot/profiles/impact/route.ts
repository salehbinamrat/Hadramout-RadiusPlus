import { prisma } from '@/server/db/client'
import { requirePermission } from '@/server/middleware/api-auth'
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope'
import { profileImpact } from '@/server/services/hotspot-profile-impact'

export async function GET(request: Request) {
  const auth = await requirePermission('hotspot.manage')
  if (!auth.authorized) return auth.response
  const scope = await resolveSessionOperatorScope(auth.session)
  if (!scope.isGlobal || scope.isDenied) return Response.json({error:'المعاينة للمدير العام فقط.'}, {status:403})
  const id = new URL(request.url).searchParams.get('id')
  if (!id || id.length > 191) return Response.json({error:'حدّد الباقة.'}, {status:400})
  const data = await prisma.$transaction(tx => profileImpact(tx,id), {isolationLevel:'RepeatableRead'})
  return data ? Response.json(data, {headers:{'Cache-Control':'private, no-store'}})
    : Response.json({error:'لم تعد الباقة متاحة.'}, {status:404})
}
