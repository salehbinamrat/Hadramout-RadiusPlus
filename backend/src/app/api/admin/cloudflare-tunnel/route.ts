import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireGlobalOperation } from '@/server/middleware/operation-access';
import { prisma } from '@/server/db/client';
import { exec, execFile } from 'child_process';
import { promisify } from 'util';
import { writeFile, mkdir } from 'fs/promises';
import { getTunnelStatus } from '@/server/network/tunnel-status';
import { tunnelOrigin, updateAuthOrigins, changeHttpPort } from '@/server/network/tunnel-settings';

const run = promisify(execFile);
const app = '/var/www/salfanet-radius';
const envPaths = ['.env','backend/.env','frontend/.env','backend/.next/standalone/backend/.env',
  'frontend/.next/standalone/frontend/.env'].map(path => app + '/' + path);
let pendingChange = false;

const execAsync = promisify(exec);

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
      ...status,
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
    switch (action) {
      case 'save_config': {
        const baseUrl = tunnelOrigin(body.tunnelDomain);
        if (!baseUrl) return NextResponse.json({error:'أدخل اسم نطاق صحيحًا دون مسار أو منفذ.'},{status:400});
        const company = await prisma.company.findFirst({select:{id:true}});
        if (!company) return NextResponse.json({error:'إعدادات المنشأة غير موجودة.'},{status:404});
        const token = typeof body.tunnelToken === 'string' ? body.tunnelToken.trim() : '';
        try {
          await updateAuthOrigins(envPaths, baseUrl, () =>
            prisma.company.update({where:{id:company.id}, data:{baseUrl}, select:{id:true}}));
        } catch {
          return NextResponse.json({error:'تعذّر إتمام حفظ النطاق. راجع إعدادات المنشأة وملفات البيئة.'},{status:500});
        }
        if (token) {
          try {
            await mkdir('/etc/cloudflared',{recursive:true});
            await writeFile('/etc/cloudflared/token',token,{encoding:'utf8',mode:0o600});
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
          // Install cloudflared via apt
          const commands = [
            'mkdir -p --mode=0755 /usr/share/keyrings',
            'curl -fsSL https://pkg.cloudflare.com/cloudflare-public-v2.gpg -o /usr/share/keyrings/cloudflare-public-v2.gpg',
            `echo 'deb [signed-by=/usr/share/keyrings/cloudflare-public-v2.gpg] https://pkg.cloudflare.com/cloudflared any main' > /etc/apt/sources.list.d/cloudflared.list`,
            'apt-get update -qq',
            'DEBIAN_FRONTEND=noninteractive apt-get install -y cloudflared',
          ];

          await execAsync(commands.join(' && '), { timeout: 120000 });
          const versionOut = await execAsync('cloudflared --version 2>&1');

          return NextResponse.json({
            success: true,
            message: 'تم تثبيت cloudflared بنجاح',
            version: versionOut.stdout.trim(),
          });
        } catch {
          return NextResponse.json({
            error: 'تعذّر تثبيت cloudflared',
          }, { status: 500 });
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
          await run('systemctl',[action,'cloudflared.service'],{timeout:30000});
          return NextResponse.json({success:true,message:'تم ' + actions[action] + '.'});
        } catch {
          return NextResponse.json({error:'تعذّر تأكيد ' + actions[action] + '. راجع حالة الخدمة.'},{status:500});
        }
      }

      case 'install_service': {
        // Install cloudflared as systemd service with token
        const { tunnelToken } = body;
        if (typeof tunnelToken !== 'string' || !tunnelToken.trim()) {
          return NextResponse.json({ error: 'رمز النفق مطلوب.' }, { status: 400 });
        }

        try {
          await run('cloudflared',['service','install',tunnelToken.trim()],{timeout:30000});
          await run('systemctl',['enable','cloudflared.service'],{timeout:30000});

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
          await changeHttpPort('/etc/nginx/sites-available/salfanet',body.port,async () => {
            await run('nginx',['-t'],{timeout:10000});
            await run('systemctl',['reload','nginx'],{timeout:20000});
          });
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
