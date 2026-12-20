import { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { routerPredicate, revenueRange, voucherSalePredicate } from '@/server/finance/revenue-series';

type Scope = Parameters<typeof routerPredicate>[0];
type Event = { id: string; action: string; status: string; username: string; createdAt: Date; metadata: string };

// Filter by the NAS at the time of the event, before pagination. Never send
// raw metadata, voucher codes or the full price document to the history UI.
export async function agentOperations(agentId: string, scope: Scope, page = 1, limit = 20) {
  const network = Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.routerId'))`;
  const issuedNetwork = Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.scope.routerId'))`;
  const rows = await prisma.$queryRaw<Event[]>`
    SELECT id, action, status, username, createdAt, metadata FROM activity_logs
    WHERE JSON_VALID(metadata) AND (
      (action='AGENT_BALANCE_ADJUSTED' AND JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.agentId')) = ${agentId}
        AND ${routerPredicate(scope,network)})
      OR (userId = ${agentId} AND userRole = 'AGENT' AND ((action = 'AGENT_GENERATE_VOUCHER' AND ${routerPredicate(scope, issuedNetwork)})
        OR (action IN ('AGENT_PDF_SHARE','AGENT_VOID','AGENT_ACCRUED','AGENT_ACCESS_REQUEST','AGENT_PRINT_ATTEMPT','AGENT_CASH_SALE','AGENT_COMMISSION_SHARE') AND ${routerPredicate(scope, network)}))))
    ORDER BY createdAt DESC, id DESC LIMIT ${limit + 1} OFFSET ${(page - 1) * limit}`;
  const operations = rows.slice(0, limit).map(row => {
    const data = JSON.parse(row.metadata);
    const common = {
      id: row.id, actor: row.username, createdAt: row.createdAt,
      count: data.voucherIds?.length ?? data.quantity ?? 0,
    };
    if (row.action === 'AGENT_BALANCE_ADJUSTED') {
      return {...common,kind:'adjustment',type:data.type,amount:data.amount,balance:data.newBalance,debt:data.debt};
    }
    if (row.action === 'AGENT_COMMISSION_SHARE') {
      return {...common,kind:'share',batch:data.batchCode,profile:data.profileName,commission:data.amount};
    }
    if (row.action === 'AGENT_CASH_SALE') {
      return { ...common, kind:'sale', batch:data.batchCode, price:data.price, commission:data.fee };
    }
    if (row.action === 'AGENT_ACCRUED' || row.action === 'AGENT_VOID') {
      return {...common,kind:row.action==='AGENT_VOID'?'void':'accrual',batch:data.batchCode,commission:data.amount,price:data.cost,debt:data.debt};
    }
    if (row.action === 'AGENT_ACCESS_REQUEST') {
      return {...common,kind:'access',voidAmount:data.voidAmount,source:data.source,action:data.action,revision:data.revision,voucherId:data.voucherId,status:row.status};
    }
    if (row.action === 'AGENT_PDF_SHARE') return {...common,kind:'pdf'};
    if (row.action === 'AGENT_PRINT_ATTEMPT') {
      return { ...common, kind: 'print', paper: data.paper, status: row.status };
    }
    return { ...common, kind: 'issue', batch: data.batchCode, profile: data.profileName,
      debit: data.costPrice, deferred: !!data.quote.credit, point:data.quote.accrualPoint,
      debt:data.quote.credit ? data.quote.credit.used + (['SALE','ACTIVATION'].includes(data.quote.accrualPoint)?0:data.costPrice) : undefined,
      commission: data.quantity * (data.quote.allocation?.own ?? data.quote.resellerFee) };
  });
  return { operations, page, hasMore: rows.length > limit };
}

// Same sale timestamp and network as the accounting dashboard. No customer
// identifier, passwords, or other agents' card data are returned.
export async function agentStatement(id:string, routerId:string, page:number, monthly:boolean, now=new Date()) {
  const scope: Scope = {allowed:true,where:{routerId}};
  const { operations, hasMore } = await agentOperations(id,scope,page);
  const fmt = monthly ? '%Y-%m' : '%Y-%m-%d';
  const since = new Date(now.getTime()+3*3600000);
  since.setUTCHours(0,0,0,0);
  if (monthly) since.setUTCMonth(since.getUTCMonth()-11,1);
  else since.setUTCDate(since.getUTCDate()-29);
  const from = new Date(since.getTime()-3*3600000);
  const range = revenueRange(from, new Date(now.getTime()+1));
  const rows = await prisma.$queryRaw<Array<{bucket:string;amount:bigint;missing:bigint}>>`
    SELECT DATE_FORMAT(DATE_ADD(COALESCE(v.soldAt,v.firstLoginAt,v.createdAt),INTERVAL 3 HOUR),${fmt}) AS bucket,
      SUM(v.snapshot_selling_price) AS amount, COUNT(*)-COUNT(v.snapshot_selling_price) AS missing
    FROM hotspot_vouchers v WHERE v.agentId=${id} AND ${voucherSalePredicate(scope,range)}
    GROUP BY bucket ORDER BY bucket DESC`;
  const [fees] = await prisma.$queryRaw<Array<{earned:bigint;paid:bigint}>>`
    SELECT SUM(s.amount) AS earned, SUM(s.paidAmount) AS paid
    FROM agent_sales s JOIN hotspot_vouchers v ON v.code=s.voucherCode
    WHERE s.agentId=${id} AND v.routerId=${routerId} AND s.paymentStatus IN ('PAID','UNPAID')`;
  return {
    page,hasMore,earned:Number(fees?.earned ?? 0),paid:Number(fees?.paid ?? 0),
    operations:operations.map(({actor,...op})=>op),
    series:rows.map(r=>({period:r.bucket,amount:Number(r.amount ?? 0),missing:Number(r.missing)})),
  };
}
