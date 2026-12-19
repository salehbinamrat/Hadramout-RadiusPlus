import { SUWAYRI_CENTER, SUWAYRI_ZOOM } from '../../../../../../packages/shared-types/src/map-defaults.ts';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';

const SINGLETON_ID = 'map-settings-singleton';

// GET /api/settings/map
export async function GET() {
  const authCheck = await requirePermission('settings.view');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const settings = await prisma.mapSettings.findFirst() ?? {
      id: SINGLETON_ID,
      defaultLat: SUWAYRI_CENTER[0],
      defaultLon: SUWAYRI_CENTER[1],
      defaultZoom: SUWAYRI_ZOOM,
      mapTheme: 'default',
      osrmApiUrl: 'http://router.project-osrm.org',
      followRoad: false,
    };
    return NextResponse.json({ settings });
  } catch (error) {
    console.error('[settings/map] Error fetching map settings:', error);
    return NextResponse.json({ error: 'تعذّر تحميل إعدادات الخريطة.' }, { status: 500 });
  }
}

function coordinate(input: unknown): number {
  if (typeof input === 'number') return input;
  if (typeof input === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(input.trim())) return Number(input);
  return NaN;
}

// PUT /api/settings/map
export async function PUT(request: NextRequest) {
  const authCheck = await requirePermission('settings.edit');
  if (!authCheck.authorized) return authCheck.response;
  try {

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'بيانات الخريطة غير صالحة.' }, { status: 400 });
    }
    const { defaultLat, defaultLon, defaultZoom, mapTheme, osrmApiUrl, followRoad } = body;

    const lat = coordinate(defaultLat);
    const lon = coordinate(defaultLon);
    const zoom = coordinate(defaultZoom);

    if (isNaN(lat) || lat < -90 || lat > 90) {
      return NextResponse.json({ error: 'خط العرض يجب أن يكون بين ‎-90 و90.' }, { status: 400 });
    }
    if (isNaN(lon) || lon < -180 || lon > 180) {
      return NextResponse.json({ error: 'خط الطول يجب أن يكون بين ‎-180 و180.' }, { status: 400 });
    }
    if (!Number.isInteger(zoom) || zoom < 1 || zoom > 20) {
      return NextResponse.json({ error: 'درجة التكبير يجب أن تكون عددًا صحيحًا من 1 إلى 20.' }, { status: 400 });
    }

    const existing = await prisma.mapSettings.findFirst();

    const data = {
      defaultLat: lat,
      defaultLon: lon,
      defaultZoom: zoom,
      mapTheme: mapTheme || 'default',
      osrmApiUrl: osrmApiUrl || 'http://router.project-osrm.org',
      followRoad: Boolean(followRoad),
    };

    const settings = existing
      ? await prisma.mapSettings.update({ where: { id: existing.id }, data })
      : await prisma.mapSettings.upsert({
          where: { id: SINGLETON_ID }, create: { id: SINGLETON_ID, ...data }, update: data,
        });

    return NextResponse.json({ settings });
  } catch (error) {
    console.error('[settings/map] Error saving map settings:', error);
    return NextResponse.json({ error: 'تعذّر حفظ إعدادات الخريطة.' }, { status: 500 });
  }
}
