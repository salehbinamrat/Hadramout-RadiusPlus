import { requirePermission } from '@/server/middleware/api-auth';
import { issueVoucherRequest } from '@/server/services/voucher-issue-request';

export const maxDuration = 300;

// Older servers must not process a resumable request as an ordinary append.
export async function POST(request: Request) {
  const auth = await requirePermission('vouchers.generate');
  if (!auth.authorized) return auth.response;
  return issueVoucherRequest(request, auth.session, true);
}
