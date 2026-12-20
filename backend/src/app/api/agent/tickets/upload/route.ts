import { NextRequest, NextResponse } from 'next/server';
import { writeFile } from 'fs/promises';
import { join } from 'path';
import { readReceiptUpload } from '@/server/services/receipt-upload';
import { claimedFilename } from '@/server/services/upload-claim';
import { getUploadDir } from '@/lib/upload-dir';
import { rateLimit } from '@/server/middleware/rate-limit';
import { requireAgentAuth } from '@/server/middleware/agent-auth';

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAgentAuth(request);
    if (!auth.authorized) return auth.response;

    const limited = await rateLimit(request, { max: 20, windowMs: 60000 });
    if (limited) {
      return NextResponse.json(
        { success: false, error: 'Too many uploads. Try again later.' },
        { status: 429 }
      );
    }

    const form = await request.formData().catch(() => null);
    const upload = form?.getAll('file').length === 1 ? await readReceiptUpload(form.get('file'), true) : null;
    if (!upload) {
      return NextResponse.json({ success: false, error: 'أرفق صورة JPG أو PNG أو WebP أو ملف PDF حتى 10 ميجابايت.' }, { status: 400 });
    }
    const filename = claimedFilename('agent:' + auth.agentId, 'tickets', upload.extension);
    await writeFile(join(getUploadDir('tickets'), filename), upload.data, { mode: 0o600, flag: 'wx' });
    return NextResponse.json({ success: true, url: `/uploads/tickets/${filename}`, filename, fileType: upload.extension },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ success: false, error: 'تعذر رفع المرفق.' }, { status: 500 });
  }
}
