import { beginAgentPrint } from './agent-print-attempt';
import { NextResponse } from 'next/server';
import { resolveVoucherPrintPassword } from '@/lib/voucher-print-policy';
import type { OperatorScope } from '@/server/auth/tenant-scope';
import { currentPrintStock } from './voucher-print-stock';
import { printVoucherHtml } from './voucher-print.service';

/** Single-page HTML and thermal tickets use the same inventory checks as bulk printing. */
export async function directVoucherPrint(body: Record<string, unknown>, scope: OperatorScope | { agentId: string }) {
  const { codes, voucherIds } = body;
  const share = body.output==='share-pdf';
  if (share && (!('agentId' in scope) || body.paper!=='80' || !Array.isArray(codes) || codes.length>12)) {
    return NextResponse.json({error:'حدد حتى ١٢ كرتًا للمشاركة.'},{status:400});
  }
  const thermal = body.output === 'thermal-text';
  const check = body.output === 'confirm-print';
  const raster = share || body.output === 'thermal-raster';
  if ((raster && body.paper !== '58' && body.paper !== '80') || !Array.isArray(codes) || !codes.length || codes.length > 500 || new Set(codes).size !== codes.length ||
      codes.some(c => typeof c !== 'string' || !c.trim() || c.length > 255) ||
      ((thermal || check || raster || voucherIds !== undefined) && (!Array.isArray(voucherIds) || voucherIds.length !== codes.length))) {
    return NextResponse.json({ error: 'حدد من 1 إلى 500 كرت متاح من الصفحة الحالية.' }, { status: 400 });
  }
  try {
    const router = typeof body.routerId === 'string' ? body.routerId : null;
    const rows = await currentPrintStock(scope, router, codes);
    const outdated = () => NextResponse.json({ error: 'تغيّرت بيانات الكرت. حدّث القائمة قبل الطباعة.' }, { status: 409 });
    if (Array.isArray(voucherIds) && rows.some((v, i) => v.id !== voucherIds[i])) return outdated();
    // A device can spend time rendering cards or connecting to a printer.
    // Re-read the live authorized inventory on handoff without returning credentials.
    if (check) {
      const times = body.times;
      if (!Array.isArray(times) || times.length !== rows.length || rows.some((v, i) => v.updatedAt.getTime() !== times[i])) {
        return outdated();
      }
      return NextResponse.json({ success: true, confirmed: true }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const track = 'agentId' in scope
      ? (templates: { id: string; version: string }[]) => beginAgentPrint(
          scope.agentId, rows, body.paper === '58' || body.paper === '80' ? body.paper : 'a4', templates, share)
      : undefined;
    if (thermal) {
      const cards = [];
      for (const v of rows) {
        const cred = resolveVoucherPrintPassword(v.voucherType, v.code, v.password);
        if (!cred.valid) return outdated();
        cards.push({
          id: v.id, code: v.code, password: cred.passwordDisplay, sellingPrice: v.snapshotSellingPrice,
          profileName: v.profile.name, speed: v.profile.speed,
          validity: `${v.profile.validityValue} ${v.profile.validityUnit}`,
        });
      }
      return NextResponse.json({ success: true, cards, attemptId: await track?.([]), times: rows.map(v => v.updatedAt.getTime()) }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const result = 'agentId' in scope ? await printVoucherHtml(body, scope.agentId, undefined, undefined, track) : await printVoucherHtml(body, undefined, scope);
    if (result.ok) {
      const final = await currentPrintStock(scope, router, codes);
      if (rows.some((v, i) => v.id !== final[i].id || v.updatedAt.getTime() !== final[i].updatedAt.getTime())) return outdated();
    }
    return result;
  } catch (error) {
    if (error instanceof Error && 'code' in error && ['CONFLICT', 'FORBIDDEN'].includes(String(error.code))) {
      return NextResponse.json({ error: error.message }, { status: error.code === 'FORBIDDEN' ? 403 : 409 });
    }
    throw error;
  }
}
