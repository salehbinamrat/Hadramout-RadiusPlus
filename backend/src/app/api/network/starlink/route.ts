import { NextResponse } from 'next/server';
import { connect } from 'node:net';
import { ZodError } from 'zod';
import { checkPermission, requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { approvedStarlinkEndpoint } from '@/lib/network/starlink-inventory';
import { expectedStarlinkIdentity, readStarlinkDiagnostics, starlinkReadiness, diagnosticTools } from '@/lib/network/starlink-diagnostics';
import { accept, current, inventory, LinkError, probe, requireLinked, save } from '@/server/services/starlink-links';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers });
function failure(error: unknown) {
  if (error instanceof LinkError) return fail(error.message, error.status);
  if (error instanceof ZodError) return fail('راجع بيانات الصحن وإصدار السجل والمنفذ.', 400);
  const code = (error as { code?: string })?.code;
  if (code === 'P2002') return fail('رقم الجهاز أو معرّف الاتصال أو منفذ الراوتر مسجّل مسبقًا.', 409);
  if (code === 'P2034' || code === 'P2025' || code === 'P2003') return fail('تغيّر الربط. حدّث القائمة قبل إعادة المحاولة.', 409);
  return fail('تعذّر إكمال طلب ستارلينك.', 500);
}
async function authorize(write: boolean) {
  const auth = write ? await requirePermission('network.edit') : await requirePermission('network.view');
  if (!auth.authorized) return auth.response;
  const scope = await resolveSessionOperatorScope(auth.session);
  if (scope.isDenied || scope.userId !== auth.userId || (!scope.isGlobal && !scope.allowedRouterIds?.length)) {
    return fail('لا يوجد راوتر متاح ضمن نطاق الحساب.', 403);
  }
  const other = await checkPermission(auth.userId, write ? 'network.view' : 'network.edit');
  if (write && !other.authorized) return other.response;
  return { scope, canEdit: other.authorized };
}
export async function GET(request: Request) {
  try {
    const auth = await authorize(false);
    if (auth instanceof Response) return auth;
    const [tools, data] = await Promise.all([diagnosticTools(), inventory(auth.scope, new URL(request.url).searchParams)]);
    return NextResponse.json({ success: true, ...data, tools, canEdit: auth.canEdit }, { headers });
  } catch (e) { return failure(e); }
}

async function store(request: Request, updating: boolean) {
  try {
    const auth = await authorize(true);
    if (auth instanceof Response) return auth;
    const terminal = await save(auth.scope, await request.json().catch(() => null), updating);
    return NextResponse.json({ success: true, terminal }, { headers, status: updating ? 200 : 201 });
  } catch (e) { return failure(e); }
}
export const POST = (request: Request) => store(request, false);
export const PUT = (request: Request) => store(request, true);

// Both manual actions use the existing host allowlist and per-host limit.
const activeProbes = new Set<string>();
async function checkPort(host: string) {
  const started = performance.now();
  const reachable = await new Promise<boolean>(resolve => {
    const socket = connect({host,port:9200});
    const finish = (value: boolean) => { socket.destroy(); resolve(value); };
    socket.setTimeout(2500);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
  const elapsedMs = Math.max(1, Math.round(performance.now() - started));
  return {
    state: reachable ? 'port-reachable' : 'port-unreachable', elapsedMs,
    // Legacy alias is strictly management port opening time.
    latencyMs: reachable ? elapsedMs : null, internetQuality: null,
    health: { scope: 'management-port', severity: reachable ? 'reachable' : 'unreachable',
      reasons: reachable ? [] : ['تعذّر الاتصال بمنفذ إدارة الصحن.'] },
  };
}

export async function PATCH(request: Request) {
  try {
    const auth = await authorize(true);
    if (auth instanceof Response) return auth;
    const { id, updatedAt, action } = probe.parse(await request.json().catch(() => null));
    const terminal = await current(auth.scope, id, updatedAt);
    requireLinked(terminal);
    const { configuration } = starlinkReadiness();
    if (['invalid', 'too-large', 'conflict'].includes(configuration.state)) {
      return fail(configuration.messageAr ?? 'تعذّر اعتماد تهيئة المسارات.', 422);
    }
    const host = approvedStarlinkEndpoint(terminal.endpointKey);
    const expected = expectedStarlinkIdentity(terminal.endpointKey);
    const response = (result: object) => NextResponse.json({ success: true, id, updatedAt, ...result }, { headers });
    if (!host) return response({ state: 'unconfigured', checkedAt: new Date() });
    if (activeProbes.has(host) || activeProbes.size >= 4) return fail('يوجد فحص جارٍ. أعد المحاولة.', 429);
    activeProbes.add(host);
    try {
      const result = action === 'diagnostics' ? await readStarlinkDiagnostics(host,expected) : await checkPort(host);
      // Permissions, client version, database binding and server configuration
      // can all change while the original call is awaiting a response.
      const latest = await authorize(true);
      if (latest instanceof Response) return latest;
      if (latest.scope.userId !== auth.scope.userId) return fail('تغيّر الحساب أثناء الفحص.', 403);
      const binding = { host, expected };
      if ('diagnostics' in result && result.state === 'diagnostics-verified') {
        const { id: actual, ...diagnostics } = result.diagnostics;
        if (!expected || actual !== expected) {
          return response({ state: 'identity-mismatch', ...await accept(latest.scope, terminal, binding) });
        }
        const receipt = await accept(latest.scope, terminal, binding, diagnostics);
        return response({ state: result.state, diagnostics, ...receipt });
      }
      const receipt = await accept(latest.scope, terminal, binding);
      return response({ ...result, ...receipt });
    } finally { activeProbes.delete(host); }
  } catch (e) { return failure(e); }
}
