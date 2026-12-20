import { createHash } from 'node:crypto';
import { Prisma, type starlinkTerminal } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@/server/db/client';
import { canAccessRouter, type OperatorScope } from '@/server/auth/tenant-scope';
import { inventoryQuery, parseTerminal, terminalVersion } from '@/lib/network/starlink-inventory';
import { starlinkReadiness } from '@/lib/network/starlink-diagnostics';

export class LinkError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const changed = () => new LinkError(409, 'تغيّر الصحن أو مساره. حدّث القائمة قبل إعادة الفحص.');
const unavailable = () => new LinkError(403, 'الصحن أو المنطقة أو الراوتر خارج النطاق المتاح.');
const invalid = () => new LinkError(400, 'راجع بيانات الصحن والموقع والراوتر ومنفذ WAN.');
const locator = { id: true, name: true } as const;
const include = { router: { select: locator }, area: { select: locator } } as const;
const text = (n: number) => z.string().trim().min(1).max(n).regex(/^[^\p{Cc}\p{Cf}]+$/u);
const linkSchema = z.object({ routerId: text(191), areaId: text(191), wanPort: text(80) }).passthrough();
const key = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const version = z.string().transform(value => {
  try { return terminalVersion(value)!; } catch { throw invalid(); }
});
export const probe = z.object({
  id: key, updatedAt: version, action: z.enum(['diagnostics', 'reachability']).default('reachability'),
}).strict();
const edit = linkSchema.extend({ id: key, updatedAt: version, confirmRelink: z.boolean().optional() });
type Terminal = Prisma.starlinkTerminalGetPayload<{ include: typeof include }>;
type Binding = { host: string | null; expected: string | null };
type Diagnostic = {
  hardwareVersion: string | null; softwareVersion: string | null; disablementCode: string | null; activeAlerts: string[] | null;
};

function areaScope(scope: OperatorScope): Prisma.pppoeAreaWhereInput {
  if (scope.isGlobal) return {};
  if (scope.allowedAreaId) return { id: scope.allowedAreaId };
  const assigned = { routerId: { in: scope.allowedRouterIds ?? [] } };
  return { OR: [{ users: { some: assigned } }, { networkDevices: { some: assigned } }, { starlinkTerminals: { some: assigned } }] };
}
function visible(scope: OperatorScope, d: starlinkTerminal) {
  if (scope.isDenied) return false;
  if (scope.isGlobal) return true;
  return linked(d) && canAccessRouter(scope, d.routerId) && (!scope.allowedAreaId || scope.allowedAreaId === d.areaId);
}
function linked(t: starlinkTerminal) { return !!(t.routerId && t.areaId && t.wanPort); }

// Never expose a route or provider identity in the inventory or the ledger.
// A deliberate re-link, including A → B → A, starts a fresh history.
function bindingKey(t: starlinkTerminal, binding: Binding) {
  return createHash('sha256').update(JSON.stringify([
    t.id, t.linkVersion, t.routerId, t.areaId, t.wanPort, t.kitNumber, t.endpointKey, binding.host, binding.expected,
  ])).digest('hex');
}
const presentation = { checkedAt: true, hardwareVersion: true, softwareVersion: true,
  disablementCode: true, activeAlerts: true, recoveredAlerts: true } as const;
type History = Prisma.starlinkReadingGetPayload<{ select: typeof presentation }>;
function present(t: Terminal, readiness: ReturnType<typeof starlinkReadiness>, readings: History[] = []) {
  return {
    id: t.id, name: t.name, site: t.site, kitNumber: t.kitNumber, endpointKey: t.endpointKey,
    latitude: t.latitude, longitude: t.longitude, notes: t.notes, updatedAt: t.updatedAt,
    routerId: t.routerId, routerName: t.router?.name ?? null, areaId: t.areaId, areaName: t.area?.name ?? null,
    wanPort: t.wanPort, linked: linked(t), ...readiness(t.endpointKey),
    history: readings.map(({ checkedAt, recoveredAlerts, ...diagnostics }) => ({ checkedAt, recoveredAlerts, diagnostics })),
  };
}

export async function inventory(scope: OperatorScope, params: URLSearchParams) {
  const query = inventoryQuery(params);
  if (!query) throw new LinkError(400, 'تحقق من رقم الصفحة وعبارة البحث.');
  const { page, limit, skip } = query;
  const assigned = { in: scope.allowedRouterIds ?? [] };
  const where: Prisma.starlinkTerminalWhereInput = {
    ...query.where,
    ...(!scope.isGlobal && { routerId: assigned, areaId: scope.allowedAreaId ?? { not: null }, wanPort: { not: null } }),
  };
  return prisma.$transaction(async tx => {
    const routers = await tx.router.findMany({
      where: scope.isGlobal ? {} : { id: assigned }, select: locator, orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const areas = await tx.pppoeArea.findMany({ where: areaScope(scope), select: locator, orderBy: { name: 'asc' } });
    const total = await tx.starlinkTerminal.count({ where });
    const rows = await tx.starlinkTerminal.findMany({
      where, include, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip, take: limit,
    });
    const readiness = starlinkReadiness();
    const bindings = new Map<string, string>();
    for (const row of rows) {
      const binding = readiness.binding(row.endpointKey);
      if (linked(row) && binding.host && binding.expected) bindings.set(row.id, bindingKey(row, binding));
    }
    const history = new Map<string, History[]>();
    if (bindings.size) {
      const result = await tx.starlinkTerminal.findMany({
        where: { id: { in: [...bindings.keys()] } },
        select: { id: true, readings: {
          where: { bindingKey: { in: [...bindings.values()] } }, select: { ...presentation, bindingKey: true },
          orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }], take: 5,
        } },
      });
      for (const entry of result) {
        history.set(entry.id, entry.readings.flatMap(({ bindingKey, ...row }) => bindingKey === bindings.get(entry.id) ? [row] : []));
      }
    }
    const latest = starlinkReadiness();
    const terminals = rows.map(t => {
      const binding = latest.binding(t.endpointKey);
      return present(t, latest, bindings.get(t.id) === bindingKey(t, binding) ? history.get(t.id) : []);
    });
    return {
      terminals, total, routers, areas, page, pageSize: limit, hasMore: skip + rows.length < total,
      configuration: latest.configuration,
    };
  }, { isolationLevel: 'RepeatableRead' });
}

type Tx = Prisma.TransactionClient;
export async function current(scope: OperatorScope, id: string, updatedAt: Date, tx: Tx = prisma) {
  const row = await tx.starlinkTerminal.findUnique({ where: { id } });
  if (!row || row.id !== id || !visible(scope, row)) throw unavailable();
  if (row.updatedAt.getTime() !== updatedAt.getTime()) throw changed();
  return row;
}

export async function save(scope: OperatorScope, body: unknown, updating: boolean) {
  const parsed = updating ? edit.parse(body) : null;
  const { routerId, areaId, wanPort, ...input } = parsed ?? linkSchema.parse(body);
  if (parsed) {
    delete input.id;
    delete input.updatedAt;
    delete input.confirmRelink;
  }
  let details: ReturnType<typeof parseTerminal>;
  try { details = parseTerminal(input); } catch { throw invalid(); }
  // Disallow silently losing optional values with an omitted edit field.
  if (parsed && ['kitNumber', 'endpointKey', 'latitude', 'longitude', 'notes'].some(field => !Object.hasOwn(input, field))) throw invalid();
  if (!canAccessRouter(scope, routerId) || (scope.allowedAreaId && scope.allowedAreaId !== areaId)) throw unavailable();
  const data = { ...details, routerId, areaId, wanPort };
  return prisma.$transaction(async tx => {
    const router = await tx.router.findUnique({ where: { id: routerId }, select: { id: true } });
    const area = await tx.pppoeArea.findFirst({ where: { AND: [areaScope(scope), { id: areaId }] }, select: { id: true } });
    if (router?.id !== routerId || area?.id !== areaId) throw unavailable();
    if (!parsed) return present(await tx.starlinkTerminal.create({ data, include }), starlinkReadiness());
    const old = await current(scope, parsed.id, parsed.updatedAt, tx);
    const relink = old.routerId !== routerId || old.areaId !== areaId || old.wanPort !== wanPort ||
      old.endpointKey !== data.endpointKey || old.kitNumber !== data.kitNumber;
    if (relink && linked(old) && !parsed.confirmRelink) {
      throw new LinkError(409, 'راجع تغييرات هوية الصحن والراوتر والمنفذ ثم أكّد إعادة الربط.');
    }
    const terminal = await tx.starlinkTerminal.update({
      where: { id: old.id, updatedAt: parsed.updatedAt }, include,
      data: { ...data, linkVersion: { increment: relink ? 1 : 0 }, updatedAt: new Date(Math.max(Date.now(), old.updatedAt.getTime() + 1)) },
    });
    return present(terminal, starlinkReadiness());
  }, { isolationLevel: 'Serializable' });
}

export function requireLinked(d: starlinkTerminal) {
  if (!linked(d)) throw new LinkError(409, 'اربط الصحن بالراوتر والمنطقة ومنفذ WAN قبل الفحص.');
}

function verify(terminal: starlinkTerminal, binding: Binding) {
  const now = starlinkReadiness().binding(terminal.endpointKey);
  if (binding.host !== now.host || binding.expected !== now.expected) throw changed();
}

// No lock is held across external I/O. Reacquire the current record and
// serialize verification + insert with edits and other worker processes.
export async function accept(scope: OperatorScope, prior: starlinkTerminal, binding: Binding, diagnostics?: Diagnostic) {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM starlink_terminals WHERE id = ${prior.id} FOR UPDATE`;
    const terminal = await current(scope, prior.id, prior.updatedAt, tx);
    verify(terminal, binding);
    const key = bindingKey(terminal, binding);
    if (key !== bindingKey(prior, binding)) throw changed();
    if (!diagnostics) return { checkedAt: new Date() };
    if (!binding.expected || !binding.host) throw changed();
    const where = { terminalId: terminal.id, bindingKey: key };
    const last = await tx.starlinkReading.findFirst({ where, orderBy: { checkedAt: 'desc' }, select: { checkedAt: true } });
    const checkedAt = new Date(Math.max(Date.now(), (last?.checkedAt.getTime() ?? 0) + 1));
    const alerts = diagnostics.activeAlerts;
    let recoveredAlerts: string[] | null = null;
    if (alerts !== null && last) {
      const previous = await tx.starlinkReading.findFirst({
        where: { ...where, activeAlerts: { not: Prisma.DbNull } }, orderBy: { checkedAt: 'desc' }, select: { activeAlerts: true },
      });
      if (Array.isArray(previous?.activeAlerts)) {
        recoveredAlerts = previous.activeAlerts.filter((name): name is string => typeof name === 'string' && !alerts.includes(name));
      }
    }
    await tx.starlinkReading.create({
      data: {
        ...where, recordedBy: scope.userId, checkedAt, hardwareVersion: diagnostics.hardwareVersion,
        softwareVersion: diagnostics.softwareVersion, disablementCode: diagnostics.disablementCode,
        activeAlerts: alerts ?? Prisma.DbNull, recoveredAlerts: recoveredAlerts ?? Prisma.DbNull,
      },
    });
    verify(terminal, binding);
    return { checkedAt, recoveredAlerts };
  });
}
