import { NextRequest, NextResponse } from 'next/server';
import { writeFile } from 'fs/promises';
import { join } from 'path';
import { getUploadDir } from '@/lib/upload-dir';
import { rateLimit, RateLimitPresets } from '@/server/middleware/rate-limit';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { claimedFilename } from '@/server/services/upload-claim';
import { readReceiptUpload } from '@/server/services/receipt-upload';

export async function POST(request: NextRequest) {
  try {
    const limited = await rateLimit(request, RateLimitPresets.strict);
    if (limited) return NextResponse.json({ error: 'محاولات كثيرة. حاول بعد دقيقة.' }, { status: 429 });
    let principal: string;
    if (request.headers.has('authorization') || request.headers.has('x-hadramout-agent')) {
      const auth = await requireAgentAuth(request);
      if (!auth.authorized) return auth.response;
      principal = 'agent:' + auth.agentId;
    } else {
      const auth = await requirePermission('invoices.create');
      if (!auth.authorized) return auth.response;
      const scope = await resolveSessionOperatorScope(auth.session);
      if (scope.isDenied) return NextResponse.json({ error: 'الدفعة خارج النطاق' }, { status: 403 });
      principal = 'admin:' + auth.userId;
    }
    const form = await request.formData().catch(() => null);
    const proof = form?.getAll('file').length === 1 ? await readReceiptUpload(form.get('file')) : null;
    if (!proof) {
      return NextResponse.json({ success: false, error: 'أرفق صورة JPG أو PNG أو WebP صالحة حتى 5 ميجابايت.' }, { status: 400 });
    }
    const filename = claimedFilename(principal, 'payment-proofs', proof.extension);
    await writeFile(join(getUploadDir('payment-proofs'), filename), proof.data, { mode: 0o600, flag: 'wx' });
    return NextResponse.json({ success: true, url: `/uploads/payment-proofs/${filename}`, filename },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ success: false, error: 'تعذر رفع إثبات الدفع.' }, { status: 500 });
  }
}
