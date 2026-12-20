import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

export const dynamic = 'force-dynamic';

const APK_DIR = '/var/data/salfanet/apk';
const VALID_ROLES = ['admin', 'customer', 'technician', 'agent', 'collector'] as const;
type RoleKey = typeof VALID_ROLES[number];

export async function GET(req: NextRequest) {
  const authCheck = await requirePermission('settings.view');
  if (!authCheck.authorized) return authCheck.response;
  const session = authCheck.session;
  if (session.user.role !== 'SUPER_ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const role = req.nextUrl.searchParams.get('role') as RoleKey;
  if (!role || !VALID_ROLES.includes(role)) {
    return NextResponse.json({ error: 'Invalid role' }, { status: 400 });
  }

  const apkPath = join(APK_DIR, role, 'app.apk');
  if (!existsSync(apkPath)) {
    return NextResponse.json({ error: 'ملف APK غير متوفر بعد. يرجى بناؤه أولاً.' }, { status: 404 });
  }

  const filename = `hadramout-${role}.apk`;
  const buf = readFileSync(apkPath);
  return new NextResponse(buf, {
    headers: {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(buf.length),
      'Cache-Control': 'no-store',
    },
  });
}
