import { z } from 'zod';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { requestVoucherAccess } from '@/server/services/agent-access-request';

const schema = z.object({
  voucherId:z.string().min(1).max(191), action:z.enum(['pause','resume','stop']),
  revision:z.number().int().min(0).max(2147483647),
}).strict();

export async function POST(request: Request) {
  const auth = await requireAgentAuth(request,'stock');
  if (!auth.authorized) return auth.response;
  const body = schema.safeParse(await request.json().catch(()=>null));
  if (!body.success) return Response.json({error:'بيانات الطلب غير صالحة.'},{status:422});
  const {voucherId,action,revision} = body.data;
  try {
    const result = await requestVoucherAccess(auth.agentId,voucherId,action,revision);
    return Response.json(result,{headers:{'Cache-Control':'private, no-store'}});
  } catch (e) {
    const conflict = (e as {code?:string}).code === 'CONFLICT';
    return Response.json({error:'راجع حالة الكرت في كشف العمليات ثم حدّث القائمة.'},{status:conflict?409:503});
  }
}
