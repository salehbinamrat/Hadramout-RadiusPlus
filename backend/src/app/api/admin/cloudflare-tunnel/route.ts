import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireGlobalOperation } from '@/server/middleware/operation-access';
import { prisma } from '@/server/db/client';
import { spawn } from 'child_process';
import { existsSync } from 'fs';
import { getTunnelStatus } from '@/server/network/tunnel-status';
import { tunnelOrigin, updateAuthOrigins } from '@/server/network/tunnel-settings';

const app = '/var/www/salfanet-radius';
const envPaths = ['.env','backend/.env','frontend/.env','backend/.next/standalone/backend/.env',
  'frontend/.next/standalone/frontend/.env'].map(path => app + '/' + path);
let pendingChange = false;

const helper = '/usr/local/sbin/hadramout-tunnel';

function control(action: string, args: Record<string, string> = {}) {
  return new Promise<void>((resolve, reject) => {
    const proc = spawn('/usr/bin/sudo', ['-n', '--', helper], {
      stdio: ['pipe', 'ignore', 'ignore'], timeout: 135_000,
    });
    proc.once('error', reject);
    proc.stdin.once('error', reject);
    proc.once('close', code => code === 0 ? resolve() : reject(new Error('tunnel operation failed')));
    proc.stdin.end(JSON.stringify({ action, ...args }));
  });
}

/**
 * GET /api/admin/cloudflare-tunnel
 * Returns current tunnel config + cloudflared service status
 */
export async function GET() {
  try {
    const authCheck = await requireGlobalOperation(requirePermission('settings.view'));
    if (!authCheck.authorized) return authCheck.response;
    const [company,status] = await Promise.all([
      prisma.company.findFirst({ select:{baseUrl:true} }),
      getTunnelStatus(),
    ]);
    return NextResponse.json({
      baseUrl: company?.baseUrl || '',
      envNextauthUrl: process.env.NEXTAUTH_URL || '',
      envAppUrl: process.env.NEXT_PUBLIC_APP_URL || '',
      ...status, helperInstalled: existsSync(helper),
    }, {headers:{'Cache-Control':'private, no-store'}});
  } catch {
    return NextResponse.json({ error:'تعذّر تحميل حالة النفق.' }, {status:500});
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireGlobalOperation(requirePermission('settings.edit'));
  if (!auth.authorized) return auth.response;
  const body = await req.json().catch(() => null);
  if (!body || typeof body.action !== 'string') return NextResponse.json({error:'طلب غير صالح.'},{status:400});
  if (pendingChange) return NextResponse.json({error:'هناك عملية قيد التنفيذ. انتظر اكتمالها.'},{status:409});
  pendingChange = true;
  try {
    const {action} = body;
    if (body.tunnelToken && !req.headers.get('origin')?.startsWith('https://')) {
      return NextResponse.json({error:'استخدم HTTPS موثوقًا أو أدخل الرمز محليًا على الخادم.'},{status:400});
    }
    if (!existsSync(helper) && (action !== 'save_config' || body.tunnelToken)) {
      return NextResponse.json({error:'ثبّت أداة إدارة النفق أولًا من نسخة الخادم المعتمدة.'},{status:503});
    }
    switch (action) {
      case 'save_config': {
        const baseUrl = tunnelOrigin(body.tunnelDomain);
        if (!baseUrl) return NextResponse.json({error:'أدخل اسم نطاق صحيحًا دون مسار أو منفذ.'},{status:400});
        const company = await prisma.company.findFirst({select:{id:true}});
        if (!company) return NextResponse.json({error:'إعدادات المنشأة غير موجودة.'},{status:404});
        const token = typeof body.tunnelToken === 'string' ? body.tunnelToken.trim() : '';
        if (token && !/^[A-Za-z0-9_+/-]{40,8192}={0,2}$/.test(token)) {
          return NextResponse.json({error:'أدخل رمز النفق وحده دون أمر التثبيت.'},{status:400});
        }
        try {
          await updateAuthOrigins(envPaths, baseUrl, () =>
            prisma.company.update({where:{id:company.id}, data:{baseUrl}, select:{id:true}}));
        } catch {
          return NextResponse.json({error:'تعذّر إتمام حفظ النطاق. راجع إعدادات المنشأة وملفات البيئة.'},{status:500});
        }
        if (token) {
          try {
            await control('save_token', { token });
          } catch {
            return NextResponse.json({success:false,baseUrl,error:'حُفظ النطاق وتعذّر حفظ رمز النفق. راجع صلاحيات الخدمة.'},{status:500});
          }
        }
        return NextResponse.json({success:true,baseUrl,message:token ?
          'حُفظ النطاق والرمز. أعد تشغيل التطبيق لتطبيق عنوان الدخول.' :
          'حُفظ النطاق. أعد تشغيل التطبيق لتطبيق عنوان الدخول.'});
      }

      case 'install': {
        try {
          await control('install');
          return NextResponse.json({ success:true, message:'تم تثبيت cloudflared والتحقق من بصمة الإصدار. أكمل تسجيل الخدمة.' });
        } catch {
          return NextResponse.json({error:'تعذّر تثبيت cloudflared. تحقق من اتصال الخادم بـ GitHub ومعمارية الجهاز وأداة النفق.'},{status:500});
        }
      }

      case 'start':
      case 'stop':
      case 'restart':
      case 'enable':
      case 'disable': {
        const actions: Record<string,string> = {
          start:'تشغيل الخدمة', stop:'إيقاف الخدمة', restart:'إعادة تشغيل الخدمة',
          enable:'تفعيل التشغيل التلقائي', disable:'تعطيل التشغيل التلقائي',
        };
        try {
          await control(action);
          return NextResponse.json({success:true,message:'تم ' + actions[action] + '.'});
        } catch {
          return NextResponse.json({error:'تعذّر تأكيد ' + actions[action] + '. راجع حالة الخدمة.'},{status:500});
        }
      }

      case 'install_service': {
        const token = typeof body.tunnelToken === 'string' ? body.tunnelToken.trim() : '';
        try {
          await control('install_service', { token });
          return NextResponse.json({
            success: true,
            message: 'تم تثبيت خدمة Cloudflared بنجاح وستعمل تلقائياً عند إقلاع الخادم.',
          });
        } catch {
          return NextResponse.json({
            error: 'تعذّر تثبيت خدمة cloudflared',
          }, { status: 500 });
        }
      }

      case 'switch_nginx_port': {
        if (body.port !== '80' && body.port !== '8080')
          return NextResponse.json({error:'اختر المنفذ 80 أو 8080.'},{status:400});
        try {
          await control(action,{port:body.port});
          return NextResponse.json({success:true,message:'تم تبديل منفذ Nginx إلى ' + body.port});
        } catch {
          return NextResponse.json({error:'تعذّر تأكيد تغيير المنفذ. راجع إعدادات Nginx.'},{status:500});
        }
      }
      default:
        return NextResponse.json({error:'الإجراء غير معروف.'},{status:400});
    }
  } catch {
    return NextResponse.json({error:'تعذّرت معالجة الطلب.'},{status:500});
  } finally {
    pendingChange = false;
  }
}
