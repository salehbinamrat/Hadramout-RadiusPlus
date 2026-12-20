import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';
import { badRequest, serverError } from '@/lib/api-response';

/**
 * GET /api/cron/telegram — get telegram bot status (native Next.js)
 * POST /api/cron/telegram — control telegram bot (start/stop)
 *
 * Previously delegated to NestJS backend — now native.
 */

export async function GET(_request: NextRequest) {
  const authCheck = await requirePermission('settings.cron', 'global');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const config = await prisma.telegramBackupSettings.findFirst();
    return NextResponse.json({
      success: true,
      data: {
        enabled: config?.enabled ?? false,
        botToken: config?.botToken ? '***configured***' : null,
        chatId: config?.chatId || null,
        schedule: config?.schedule || 'daily',
        scheduleTime: config?.scheduleTime || '02:00',
        lastSyncAt: null,
      },
    });
  } catch {
    return serverError();
  }
}

export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('settings.cron', 'global');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const body = await request.json();
    const { action } = body;
    if (!action || !['start', 'stop', 'test', 'restart'].includes(action)) {
      return badRequest('Action must be start, stop, restart, or test');
    }

    if (action === 'test') {
      const { sendTelegramMessage } = await import('@/server/services/notifications/telegram.service');
      const config = await prisma.telegramBackupSettings.findFirst();
      if (!config?.botToken || !config?.chatId) {
        return badRequest('Telegram bot not configured');
      }
      try {
        const sent = await sendTelegramMessage(
          { botToken: config.botToken, chatId: config.chatId },
          '🤖 Test message from Salfanet Cron'
        );
        if (!sent.success) return serverError()
        return NextResponse.json({ success: true, message: 'Test message sent' });
      } catch {
        return serverError();
      }
    }

    // The runner reads the settings on every run, so there is nothing to restart.
    if (action === 'restart') {
      return NextResponse.json({ success: true, message: 'سيتم تطبيق الإعدادات في الموعد المجدول التالي' });
    }

    // start/stop — just toggle enabled flag
    const enabled = action === 'start';
    const { count } = await prisma.telegramBackupSettings.updateMany({ data: { enabled } });
    if (!count) return badRequest('لم تُضبط خدمة النسخ الاحتياطي بعد.');

    return NextResponse.json({
      success: true,
      message: enabled ? 'تم تفعيل الجدول' : 'تم تعطيل الجدول',
    });
  } catch {
    return serverError();
  }
}
