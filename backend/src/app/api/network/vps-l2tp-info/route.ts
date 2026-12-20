import { NextResponse } from 'next/server'
import { requirePermission } from '@/server/middleware/api-auth'
import { requireGlobalOperation } from '@/server/middleware/operation-access';
import { readFile } from 'fs/promises'

const L2TP_INFO_FILE = '/etc/salfanet/l2tp/l2tp-server-info.json'

export async function GET(request: Request) {
  const summary = new URL(request.url).searchParams.get('view') === 'summary'
  const authCheck = await requireGlobalOperation(requirePermission(summary ? 'vpn.view' : 'network.view'))
  if (!authCheck.authorized) return authCheck.response

  try {
    const raw = await readFile(L2TP_INFO_FILE, 'utf8')
    const info = JSON.parse(raw)
    const headers = { 'Cache-Control':'private, no-store' }
    if (summary) {
      const { publicIp, subnet, localIp, poolStart, poolEnd, gateway } = info
      return NextResponse.json({installed:true,publicIp,subnet,localIp,poolStart,poolEnd,gateway},{headers})
    }
    return NextResponse.json({ installed: true, ...info },{headers})
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      return NextResponse.json({error:'تعذّرت قراءة إعدادات L2TP.'},{status:503})
    return NextResponse.json({
      installed: false,
      message: 'خادم L2TP/IPsec غير مثبت بعد على هذا الخادم. يرجى تشغيل سكربت install-l2tp-server.sh أولاً.',
    })
  }
}
