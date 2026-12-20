import { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { routerPredicate } from '@/server/finance/revenue-series';

type Scope = Parameters<typeof routerPredicate>[0];
type Event = { id: string; action: string; status: string; username: string; createdAt: Date; metadata: string };

// Filter by the NAS at the time of the event, before pagination. Never send
// raw metadata, voucher codes or the full price document to the history UI.
export async function agentOperations(agentId: string, scope: Scope, page = 1, limit = 20) {
  const network = Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.routerId'))`;
  const issuedNetwork = Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.scope.routerId'))`;
  const rows = await prisma.$queryRaw<Event[]>`
    SELECT id, action, status, username, createdAt, metadata FROM activity_logs
    WHERE userId = ${agentId} AND userRole = 'AGENT' AND JSON_VALID(metadata)
      AND ((action = 'AGENT_GENERATE_VOUCHER' AND ${routerPredicate(scope, issuedNetwork)})
        OR (action IN ('AGENT_PRINT_ATTEMPT','AGENT_CASH_SALE') AND ${routerPredicate(scope, network)}))
    ORDER BY createdAt DESC, id DESC LIMIT ${limit + 1} OFFSET ${(page - 1) * limit}`;
  const operations = rows.slice(0, limit).map(row => {
    const data = JSON.parse(row.metadata);
    const common = {
      id: row.id, actor: row.username, createdAt: row.createdAt,
      count: data.voucherIds.length,
    };
    if (row.action === 'AGENT_CASH_SALE') {
      return { ...common, kind:'sale', batch:data.batchCode, price:data.price, commission:data.fee };
    }
    if (row.action === 'AGENT_PRINT_ATTEMPT') {
      return { ...common, kind: 'print', paper: data.paper, status: row.status };
    }
    return { ...common, kind: 'issue', batch: data.batchCode, profile: data.profileName,
      debit: data.costPrice, commission: data.quantity * data.quote.resellerFee };
  });
  return { operations, page, hasMore: rows.length > limit };
}
