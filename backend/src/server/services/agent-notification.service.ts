import 'server-only';
import { prisma } from '@/server/db/client';
import { sendWebPushToAgent } from '@/server/services/push-notification.service';
import { sendFcmToAgent } from '@/server/services/fcm-push.service';

/**
 * Create an agent notification AND send a web push notification in one call.
 * Use this instead of prisma.agentNotification.create to ensure push is always sent.
 */
export async function createAgentNotificationAndPush(
  agentId: string,
  data: {
    type: string;
    title: string;
    message: string;
    link?: string;
  },
): Promise<void> {
  try {
    await prisma.agentNotification.create({
      data: {
        agentId,
        type: data.type,
        title: data.title,
        message: data.message,
        link: data.link || null,
      },
    });
  } catch {
    console.error('[AgentNotif] Failed to create notification');
  }

  // A delayed browser subscription must not prevent the phone push.
  const payload = {
    title: data.title,
    body: data.message,
    url: data.link || '/agent/dashboard',
    tag: data.type,
    data: { type: data.type },
  };
  const results = await Promise.allSettled([
    sendWebPushToAgent(agentId, payload),
    sendFcmToAgent(agentId, payload),
  ]);
  for (const [i, result] of results.entries()) {
    if (result.status === 'rejected' || result.value.failed > 0) {
      console.warn(i === 0 ? '[AgentNotif] Web push incomplete' : '[AgentNotif] FCM incomplete');
    }
  }
}
