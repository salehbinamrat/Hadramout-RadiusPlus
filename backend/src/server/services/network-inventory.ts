import { Prisma, type networkDevice } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@/server/db/client';
import { canAccessRouter, type OperatorScope } from '@/server/auth/tenant-scope';

export class InventoryError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const text = (n: number) => z.string().trim().min(1).max(n).regex(/^[^\p{Cc}\p{Cf}]+$/u);
const id = text(191);
const kind = z.enum(['ANTENNA', 'AP', 'CLIENT']);
const asset = z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/).transform(value => value.toUpperCase());
const querySchema = z.object({
  q: z.string().trim().max(100).default(''),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  routerId: id.optional(), areaId: id.optional(), kind: kind.optional(),
}).strict();
const identity = { id, version: z.number().int().positive() };
const registration = z.object({
  assetTag: asset, name: text(120), kind, routerId: id, areaId: id,
  port: text(80), linkType: text(48), capacityMbps: z.number().int().positive().max(2147483647).nullish(),
  apTag: asset.nullish(), customerUsername: id.nullish(),
}).strict();
const update = registration.extend(identity);
const reading = z.object({
  ...identity, observedAt: z.iso.datetime({ offset: true }), status: z.enum(['ONLINE', 'OFFLINE', 'UNKNOWN']),
  frequencyMHz: z.number().int().min(1).max(1000000).nullish(),
  signalDbm: z.number().int().min(-200).max(0).nullish(),
  connectedClients: z.number().int().min(0).max(2147483647).nullish(),
}).strict();

export type InventoryAccess = { scope: OperatorScope; canManage: boolean; canLink: boolean };
const unavailable = () => new InventoryError(403, 'الجهاز أو الراوتر أو المنطقة غير متاح ضمن صلاحياتك.');
const changed = () => new InventoryError(409, 'تغيّرت بيانات الجهاز. حدّث القائمة وأعد فتحه.');
const locator = { id: true, name: true } as const;

// A router-only operator may only choose areas already associated with an
// assigned router. Explicit area and router restrictions are intersected.
function areaScope(scope: OperatorScope): Prisma.pppoeAreaWhereInput {
  if (scope.isGlobal) return {};
  if (scope.allowedAreaId) return { id: scope.allowedAreaId };
  const inScope = { routerId: { in: scope.allowedRouterIds ?? [] } };
  return { OR: [{ users: { some: inScope } }, { networkDevices: { some: inScope } }] };
}
function permitted(scope: OperatorScope, routerId: string, areaId: string) {
  return canAccessRouter(scope, routerId) && (!scope.allowedAreaId || scope.allowedAreaId === areaId);
}
function sameLocation(a: { routerId: string; areaId: string }, b: { routerId: string | null; areaId: string | null }) {
  return a.routerId === b.routerId && a.areaId === b.areaId;
}

export async function listInventory(access: InventoryAccess, params: URLSearchParams) {
  const { scope, canManage, canLink } = access;
  const values = Object.fromEntries(params);
  for (const key of ['kind', 'routerId', 'areaId']) if (values[key] === '') delete values[key];
  const { q, page, limit, routerId, areaId, kind } = querySchema.parse(values);
  const routerIds = scope.isGlobal ? undefined : { in: scope.allowedRouterIds ?? [] };
  const contains = q.replace(/[\\%_]/g, '\\$&');
  const where: Prisma.networkDeviceWhereInput = {
    routerId: routerId ?? routerIds, areaId: areaId ?? scope.allowedAreaId ?? undefined, kind,
    ...(q ? { OR: [{ name: { contains } }, { assetTag: { contains } }, { port: { contains } }] } : {}),
  };
  return prisma.$transaction(async tx => {
    const routers = await tx.router.findMany({ where: { id: routerIds }, select: locator, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    const areas = await tx.pppoeArea.findMany({ where: areaScope(scope), select: locator, orderBy: { name: 'asc' } });
    if ((routerId && !routers.some(r => r.id === routerId)) || (areaId && !areas.some(a => a.id === areaId))) throw unavailable();
    const total = await tx.networkDevice.count({ where });
    const rows = await tx.networkDevice.findMany({
      where, orderBy: { assetTag: 'asc' }, skip: (page - 1) * limit, take: limit,
      include: {
        router: { select: locator }, area: { select: locator },
        ap: { select: { assetTag: true, routerId: true, areaId: true, port: true } },
        user: canLink ? { select: { username: true, routerId: true, areaId: true } } : false,
      },
    });
    let linkedAccounts: number | null = null;
    if (canLink) {
      // A customer's account can move independently of the equipment.
      // Count at the database, keeping application memory bounded per page.
      const area = areaId ?? scope.allowedAreaId;
      const term = '%' + contains + '%';
      const [links] = await tx.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(DISTINCT d.userId) AS count
        FROM network_devices d JOIN pppoe_users u ON d.userId = u.id
          AND d.routerId = u.routerId AND d.areaId = u.areaId
        WHERE 1=1
          ${routerId ? Prisma.sql`AND d.routerId = ${routerId}` : routerIds ? Prisma.sql`AND d.routerId IN (${Prisma.join(routerIds.in)})` : Prisma.empty}
          ${area ? Prisma.sql`AND d.areaId = ${area}` : Prisma.empty}
          ${kind ? Prisma.sql`AND d.kind = ${kind}` : Prisma.empty}
          ${q ? Prisma.sql`AND (d.name LIKE ${term} OR d.assetTag LIKE ${term} OR d.port LIKE ${term})` : Prisma.empty}`;
      linkedAccounts = Number(links.count);
    }
    const devices = rows.map(d => ({
      id: d.id, assetTag: d.assetTag, kind: d.kind, name: d.name, version: d.version,
      routerId: d.routerId, routerName: d.router.name, areaId: d.areaId, areaName: d.area.name,
      port: d.port, linkType: d.linkType, capacityMbps: d.capacityMbps,
      apTag: d.ap && sameLocation(d, d.ap) && d.port === d.ap.port ? d.ap.assetTag : null,
      customerUsername: canLink && d.user && sameLocation(d, d.user) ? d.user.username : null,
      lastSeenAt: d.lastSeenAt,
      reading: d.observedAt && d.source && d.status ? {
        source: d.source, observedAt: d.observedAt, status: d.status,
        frequencyMHz: d.frequencyMHz, signalDbm: d.signalDbm, connectedClients: d.connectedClients,
      } : null,
    }));
    return { devices, total, page, totalPages: Math.ceil(total / limit), routers, areas, canManage, canLink, linkedAccounts };
  }, { isolationLevel: 'RepeatableRead' });
}

type Tx = Prisma.TransactionClient;
async function current(tx: Tx, scope: OperatorScope, input: { id: string; version: number }) {
  const d = await tx.networkDevice.findUnique({ where: { id: input.id } });
  if (!d || d.id !== input.id || !permitted(scope, d.routerId, d.areaId)) throw unavailable();
  if (d.version !== input.version) throw changed();
  return d;
}
const receipt = { id: true, assetTag: true, version: true } as const;
const noReading = {
  observedAt: null, lastSeenAt: null, status: null, source: null, recordedBy: null,
  frequencyMHz: null, signalDbm: null, connectedClients: null,
};

async function recordReading(tx: Tx, scope: OperatorScope, body: unknown) {
  const input = reading.parse(body);
  const d = await current(tx, scope, input);
  if (d.kind === 'ANTENNA') throw new InventoryError(400, 'الهوائي السلبي لا يقدّم قراءات.');
  const observedAt = new Date(input.observedAt);
  if (observedAt > new Date() || observedAt.getUTCFullYear() < 1000) {
    throw new InventoryError(400, 'اختر وقت قراءة صالحًا لا يتجاوز الوقت الحالي.');
  }
  if (d.observedAt && d.observedAt >= observedAt) throw new InventoryError(409, 'القراءة المسجلة أحدث أو في الوقت نفسه.');
  const { status, frequencyMHz, signalDbm, connectedClients } = input;
  const measured = frequencyMHz != null || signalDbm != null || connectedClients != null;
  if ((d.kind !== 'AP' && connectedClients != null) || (status === 'OFFLINE' && measured)) {
    throw new InventoryError(400, 'لا تتفق القياسات مع نوع الجهاز أو حالة الاتصال.');
  }
  return tx.networkDevice.update({
    where: { id: d.id, version: d.version }, select: receipt,
    data: {
      version: { increment: 1 }, observedAt, status, source: 'MANUAL', recordedBy: scope.userId,
      lastSeenAt: status === 'ONLINE' ? observedAt : d.lastSeenAt,
      frequencyMHz: frequencyMHz ?? null, signalDbm: signalDbm ?? null, connectedClients: connectedClients ?? null,
    },
  });
}

async function register(tx: Tx, access: InventoryAccess, data: z.infer<typeof registration>, old: networkDevice | null) {
  const { scope, canLink } = access;
  const { assetTag, kind, routerId, areaId, port, apTag, customerUsername } = data;
  if (old && (assetTag !== old.assetTag || kind !== old.kind)) throw new InventoryError(400, 'معرّف العهدة ونوع الجهاز ثابتان.');
  if (!permitted(scope, routerId, areaId)) throw unavailable();
  const router = await tx.router.findUnique({ where: { id: routerId }, select: { id: true } });
  const area = await tx.pppoeArea.findFirst({ where: { AND: [areaScope(scope), { id: areaId }] }, select: { id: true } });
  if (router?.id !== routerId || area?.id !== areaId) throw unavailable();
  if ((apTag || customerUsername) && kind !== 'CLIENT') throw new InventoryError(400, 'الربط بالمشترك أو نقطة الوصول يخصّ الجهاز الطرفي.');
  let apId: string | null = null;
  if (apTag) {
    const ap = await tx.networkDevice.findUnique({ where: { assetTag: apTag } });
    if (!ap || ap.kind !== 'AP' || !sameLocation(data, ap) || ap.port !== port) {
      throw new InventoryError(400, 'تحقّق من معرّف نقطة الوصول ومطابقة الراوتر والمنطقة والمنفذ.');
    }
    apId = ap.id;
  }
  let userId = old?.userId ?? null;
  if (customerUsername !== undefined) {
    if (!canLink) throw new InventoryError(403, 'لا تملك صلاحية ربط الحسابات.');
    const user = customerUsername ? await tx.pppoeUser.findUnique({
      where: { username: customerUsername }, select: { id: true, username: true, routerId: true, areaId: true },
    }) : null;
    if (customerUsername && (!user || user.username !== customerUsername || !sameLocation(data, user))) {
      throw new InventoryError(400, 'تحقّق من اسم المستخدم ومطابقة الراوتر والمنطقة.');
    }
    userId = user?.id ?? null;
  } else if (userId && old && !sameLocation(data, old)) {
    throw new InventoryError(409, 'راجع ربط حساب المشترك قبل نقل الجهاز.');
  }
  const fields = { name: data.name, areaId, routerId, port, linkType: data.linkType, capacityMbps: data.capacityMbps ?? null, userId, apId };
  if (!old) return tx.networkDevice.create({ data: { ...fields, kind, assetTag }, select: receipt });
  const moved = !sameLocation(data, old) || port !== old.port || apId !== old.apId;
  if (moved && kind === 'AP' && await tx.networkDevice.count({ where: { apId: old.id } })) {
    throw new InventoryError(409, 'انقل الأجهزة الطرفية أو افصل ارتباطها أولًا قبل نقل نقطة الوصول.');
  }
  return tx.networkDevice.update({
    where: { id: old.id, version: old.version }, select: receipt,
    data: { ...fields, version: { increment: 1 }, ...(moved ? noReading : {}) },
  });
}

export function saveInventory(access: InventoryAccess, method: 'POST' | 'PUT' | 'PATCH', body: unknown) {
  // Serialize AP moves with attachment validation. The version check also
  // rejects readings taken against an earlier location or connection.
  return prisma.$transaction(async tx => {
    if (method === 'PATCH') return recordReading(tx, access.scope, body);
    if (method === 'POST') return register(tx, access, registration.parse(body), null);
    const input = update.parse(body);
    return register(tx, access, input, await current(tx, access.scope, input));
  }, { isolationLevel: 'Serializable' });
}
