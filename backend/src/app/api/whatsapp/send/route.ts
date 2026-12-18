import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { WhatsAppService, WhatsAppSendError } from '@/server/services/notifications/whatsapp.service';
import { rateLimit } from '@/server/middleware/rate-limit';
import { parseManualWhatsAppInput } from '@/lib/voucher-whatsapp-input';

export async function POST(request: NextRequest) {
  try {
    const authCheck = await requirePermission('whatsapp.send');
    if (!authCheck.authorized) return authCheck.response;
    // Rate limit: 20 per minute per IP — prevent WA API abuse
    const limited = await rateLimit(request, { max: 20, windowMs: 60 * 1000 });
    if (limited) {
      return NextResponse.json(
        { success: false, error: 'Rate limit exceeded. Max 20 messages/minute.' },
        { status: 429 }
      );
    }

    const input = parseManualWhatsAppInput(await request.json().catch(() => null));
    if (!input) {
      return NextResponse.json(
        { success: false, error: 'أدخل رقمًا دوليًا صحيح الصيغة ورسالة غير فارغة.' },
        { status: 400 }
      );
    }
    const { phone, message } = input;

    // Use WhatsApp failover service
    try {
      const result = await WhatsAppService.sendMessage({ phone, message, international: true });
      return NextResponse.json({
        success: true,
        provider: result.provider,
        attempts: result.attempts,
        response: result.response,
      });
    } catch (sendError) {
      if (!(sendError instanceof WhatsAppSendError)) throw sendError;
      // Per-provider details so the admin sees which provider failed and why.
      const providerDetails = sendError.attempts
        .map((a) => `${a.provider} (${a.type}): ${a.error || 'unknown error'}`)
        .join(' | ');
      return NextResponse.json(
        {
          success: false,
          error: providerDetails || sendError.message,
          detail: sendError.message,
          attempts: sendError.attempts,
        },
        { status: 500 }
      );
    }
  } catch (error: any) {
    console.error('Send API error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to send message' },
      { status: 500 }
    );
  }
}
