/**
 * GET /api/network/connections
 *
 * Returns all cable_segments grouped by cable, with resolved coordinates
 * for rendering polylines on the unified map.
 *
 * Groups multiple segments between the same device pair (same cable)
 * into a single connection line for the map.
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { located, mapScopeToken } from '@/server/services/map-scope';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { requirePermission } from '@/server/middleware/api-auth';
import { requireGlobalOperation } from '@/server/middleware/operation-access';

// Color mapping for connection types
const CONNECTION_COLORS: Record<string, string> = {
  'OTB:JOINT_CLOSURE': '#a855f7',      // violet (feeder → JC)
  'JOINT_CLOSURE:JOINT_CLOSURE': '#8b5cf6', // purple (JC → JC branch)
  'JOINT_CLOSURE:ODC': '#06b6d4',      // cyan (JC → ODC)
  'JOINT_CLOSURE:ODP': '#10b981',      // emerald (JC → ODP)
  'ODC:ODP': '#22c55e',                // green (ODC → ODP)
  'ODP:ODP': '#84cc16',                // lime (ODP daisy-chain)
  'OTB:ODC': '#3b82f6',                // blue (OTB → ODC)
  'OLT:OTB': '#6366f1',                // indigo (OLT → OTB)
  'OLT:ODC': '#0ea5e9',                // sky (OLT → ODC)
  'OLT:ODP': '#14b8a6',                // teal (OLT → ODP)
  'DEFAULT': '#6b7280',                // gray fallback
};

export async function GET(_request: NextRequest) {
  const authCheck = await requirePermission('network.view');
  if (!authCheck.authorized) return authCheck.response;
  // Cable data covers all sites. Do not return a global graph to a scoped map.
  const scope = await resolveSessionOperatorScope(authCheck.session);
  if (!scope.isGlobal || scope.isDenied) {
    return NextResponse.json({ error: 'خطوط الربط تشمل عدة مواقع وتتطلب صلاحية جميع الشبكات.' }, { status: 403 });
  }
  try {

    const segments = await prisma.cable_segments.findMany({
      where: { status: 'ACTIVE' },
      select: {
        id: true,
        cableId: true,
        fromDeviceType: true,
        fromDeviceId: true,
        fromPort: true,
        toDeviceType: true,
        toDeviceId: true,
        toPort: true,
        lengthMeters: true,
        cable: {
          select: { id: true, code: true, name: true, tubeCount: true, coresPerTube: true, totalCores: true },
        },
      },
    });

    // IDs are unique inside a device table only. Use the same typed keys for
    // physical cable segments and derived parent lines.
    const [allOlts, allOtbs, allOdcs, allOdps, allJcs] = await Promise.all([
      prisma.networkOLT.findMany({ where: located, select: { id: true, name: true, latitude: true, longitude: true } }),
      prisma.network_otbs.findMany({ where: located, select: { id: true, name: true, code: true, latitude: true, longitude: true, oltId: true } }),
      prisma.networkODC.findMany({ where: located, select: { id: true, name: true, latitude: true, longitude: true, oltId: true, otbId: true } }),
      prisma.networkODP.findMany({ where: located, select: { id: true, name: true, latitude: true, longitude: true, oltId: true, odcId: true, parentOdpId: true } }),
      prisma.network_joint_closures.findMany({ where: located, select: { id: true, name: true, code: true, latitude: true, longitude: true } }),
    ]);
    type Dev = { id: string; type: string; name: string; code: string; lat: number; lng: number };
    const dev = new Map<string, Dev>();
    for (const o of allOlts) dev.set('OLT:' + o.id, { id: o.id, type: 'OLT', name: o.name, code: o.name, lat: o.latitude, lng: o.longitude });
    for (const o of allOtbs) dev.set('OTB:' + o.id, { id: o.id, type: 'OTB', name: o.name, code: o.code, lat: o.latitude, lng: o.longitude });
    for (const o of allOdcs) dev.set('ODC:' + o.id, { id: o.id, type: 'ODC', name: o.name, code: o.name, lat: o.latitude, lng: o.longitude });
    for (const o of allOdps) dev.set('ODP:' + o.id, { id: o.id, type: 'ODP', name: o.name, code: o.name, lat: o.latitude, lng: o.longitude });

    for (const o of allJcs) dev.set('JOINT_CLOSURE:' + o.id, { id: o.id, type: 'JOINT_CLOSURE', name: o.name, code: o.code, lat: o.latitude, lng: o.longitude });

    // Group segments by device pair (fromDeviceId + toDeviceId + cableId)
    const groupMap = new Map<string, {
      cableId: string;
      cable: any;
      fromDeviceType: string;
      fromDeviceId: string;
      toDeviceType: string;
      toDeviceId: string;
      segmentCount: number;
      tubeNumbers: number[];
      lengthMeters: number;
    }>();

    for (const seg of segments) {
      // Skip UNLINKED endpoints
      if (seg.toDeviceId === 'unlinked' || seg.fromDeviceId === 'unlinked') continue;

      const key = JSON.stringify([seg.fromDeviceType, seg.fromDeviceId, seg.toDeviceType, seg.toDeviceId, seg.cableId]);
      if (!groupMap.has(key)) {
        groupMap.set(key, {
          cableId: seg.cableId,
          cable: seg.cable,
          fromDeviceType: seg.fromDeviceType,
          fromDeviceId: seg.fromDeviceId,
          toDeviceType: seg.toDeviceType,
          toDeviceId: seg.toDeviceId,
          segmentCount: 0,
          tubeNumbers: [],
          lengthMeters: Number(seg.lengthMeters) || 0,
        });
      }
      const group = groupMap.get(key)!;
      group.segmentCount++;
      if (seg.fromPort) group.tubeNumbers.push(seg.fromPort);
    }

    const connections = [];
    for (const [key, group] of groupMap) {
      const fromNode = dev.get(group.fromDeviceType + ':' + group.fromDeviceId);
      const toNode = dev.get(group.toDeviceType + ':' + group.toDeviceId);
      if (!fromNode || !toNode) continue; // skip if coordinates not found

      const colorKey = `${group.fromDeviceType}:${group.toDeviceType}`;
      const color = CONNECTION_COLORS[colorKey] || CONNECTION_COLORS.DEFAULT;

      connections.push({
        id: key,
        cableId: group.cableId,
        cableName: group.cable?.name ?? group.cableId,
        cableCode: group.cable?.code,
        from: {
          id: group.fromDeviceId,
          type: group.fromDeviceType,
          name: fromNode.name,
          code: fromNode.code,
          lat: Number(fromNode.lat),
          lng: Number(fromNode.lng),
        },
        to: {
          id: group.toDeviceId,
          type: group.toDeviceType,
          name: toNode.name,
          code: toNode.code,
          lat: Number(toNode.lat),
          lng: Number(toNode.lng),
        },
        segmentCount: group.segmentCount,
        tubeCount: group.cable?.tubeCount ?? group.segmentCount,
        coresPerTube: group.cable?.coresPerTube ?? 12,
        totalCores: group.cable?.totalCores ?? (group.segmentCount * 12),
        lengthMeters: group.lengthMeters,
        color,
      });
    }

    // ── Auto-derived relation lines ────────────────────────────────────────
    // Parent links already stored on the infrastructure records (OTB→OLT,
    // ODC→OTB/OLT, ODP→parent ODP/ODC/OLT) are drawn automatically — no cable
    // segment or manual "connect" step is needed. A pair that already has a
    // real cable segment keeps the cable line instead of a duplicate.
    const pairKey = (a: string, b: string) => JSON.stringify([a, b].sort());
    const cabled = new Set(connections.map(c => pairKey(c.from.type + ':' + c.from.id, c.to.type + ':' + c.to.id)));

    const relations: Array<[string, string]> = []; // [parentId, childId]
    for (const o of allOtbs) if (o.oltId) relations.push(['OLT:' + o.oltId, 'OTB:' + o.id]);
    for (const o of allOdcs) {
      const parent = o.otbId ? 'OTB:' + o.otbId : 'OLT:' + o.oltId;
      relations.push([parent, 'ODC:' + o.id]);
    }
    for (const o of allOdps) {
      const parent = o.parentOdpId ? 'ODP:' + o.parentOdpId : o.odcId ? 'ODC:' + o.odcId : o.oltId ? 'OLT:' + o.oltId : null;
      if (parent) relations.push([parent, 'ODP:' + o.id]);
    }

    for (const [parentId, childId] of relations) {
      const from = dev.get(parentId);
      const to = dev.get(childId);
      if (!from || !to || cabled.has(pairKey(parentId, childId))) continue;
      connections.push({
        id: `rel:${pairKey(parentId, childId)}`,
        cableId: '',
        cableName: 'ربط تلقائي',
        cableCode: undefined,
        from: { id: from.id, type: from.type, name: from.name, code: from.code, lat: Number(from.lat), lng: Number(from.lng) },
        to: { id: to.id, type: to.type, name: to.name, code: to.code, lat: Number(to.lat), lng: Number(to.lng) },
        segmentCount: 0,
        tubeCount: 0,
        coresPerTube: 0,
        totalCores: 0,
        lengthMeters: 0,
        color: CONNECTION_COLORS[`${from.type}:${to.type}`] || CONNECTION_COLORS.DEFAULT,
        derived: true,
      });
    }

    return NextResponse.json({ scopeToken: mapScopeToken(scope), connections }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'تعذّر تحميل خطوط الربط.' }, { status: 500 });
  }
}

/**
 * DELETE /api/network/connections?from=xxx&to=xxx
 * Deletes all cable_segments between two devices (and optionally the cable if orphaned)
 */
export async function DELETE(request: NextRequest) {
  const authCheck = await requireGlobalOperation(requirePermission('network.edit'));
  if (!authCheck.authorized) return authCheck.response;
  try {

    const url = new URL(request.url);
    const fromId = url.searchParams.get('from');
    const toId = url.searchParams.get('to');

    if (!fromId || !toId) {
      return NextResponse.json({ error: 'from and to query params are required' }, { status: 400 });
    }

    // Find all segments between these two devices (both directions)
    const segments = await prisma.cable_segments.findMany({
      where: {
        OR: [
          { fromDeviceId: fromId, toDeviceId: toId },
          { fromDeviceId: toId, toDeviceId: fromId },
        ],
      },
      select: { id: true, cableId: true },
    });

    if (segments.length === 0) {
      return NextResponse.json({ error: 'No connection found between these devices' }, { status: 404 });
    }

    const ids = segments.map((s: any) => s.id);
    await prisma.cable_segments.deleteMany({ where: { id: { in: ids } } });

    // Check if any cables are now orphaned (no segments left) and clean up
    const cableIds = [...new Set(segments.map((s: any) => s.cableId))];
    for (const cableId of cableIds) {
      const remaining = await prisma.cable_segments.count({ where: { cableId } });
      if (remaining === 0) {
        await prisma.fiber_tubes.deleteMany({ where: { cableId } });
        await prisma.fiber_cables.delete({ where: { id: String(cableId) } }).catch(() => {});
      }
    }

    return NextResponse.json({
      success: true,
      deleted: segments.length,
      message: `Deleted ${segments.length} segment(s) between the devices`,
    });
  } catch (error: any) {
    console.error('[CONNECTIONS_DELETE]', error);
    return NextResponse.json({ error: 'Failed to delete connection', details: error.message }, { status: 500 });
  }
}
