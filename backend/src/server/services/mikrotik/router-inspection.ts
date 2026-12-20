import type { RouterOSAPI } from 'node-routeros';
import { redactSensitiveSecrets } from '@/lib/radius-security-policy';

// Only read settings. Never return raw rows, which can contain NAS secrets.
const sources = [
  ['identity', 'هوية الراوتر', '/system/identity/print'],
  ['radius', 'مدخلات RADIUS', '/radius/print'],
  ['incoming', 'استقبال أوامر CoA', '/radius/incoming/print'],
  ['hotspot', 'ملفات هوتسبوت التي تستخدم RADIUS', '/ip/hotspot/profile/print'],
] as const;

type Field = typeof sources[number][0];
type Outcome = 'success' | 'failed' | 'unsupported';
type Reading = { id: Field; titleAr: string; state: Outcome; detailAr: string };
type Connection = { host: string; port: number; username: string; password: string };

function summarize(readings: Reading[], authenticated: boolean) {
  const completed = readings.filter(read => read.state === 'success').length;
  const ok = completed === readings.length;
  const state = ok ? 'complete' : completed ? 'partial'
    : readings.every(read => read.state === 'unsupported') ? 'unsupported' : 'failed';
  const error = ok ? null : state === 'unsupported' ? 'لا يدعم الجهاز قراءات RouterOS المطلوبة.'
    : completed ? `قراءة جزئية لإعدادات RouterOS. نجحت ${completed} من ${readings.length}.`
    : 'تعذّرت جميع قراءات RouterOS.';
  return { state, ok, completed, readings, authenticated, error };
}

function emptyValues() {
  return {
    identity: null as string | null,
    radiusEntriesCount: null as number | null,
    incomingCoaEnabled: null as boolean | null,
    incomingCoaPort: null as number | null,
    hotspotRadiusProfilesCount: null as number | null,
  };
}

export function unavailableInspection(detailAr: string, state: Exclude<Outcome, 'success'> = 'failed') {
  return {
    ...emptyValues(),
    ...summarize(sources.map(([id, titleAr]) => ({ id, titleAr, state, detailAr })), false),
  };
}

function flag(value: unknown) {
  switch (String(value).toLowerCase()) {
    case 'true': case 'yes': return true;
    case 'false': case 'no': return false;
    default: return null;
  }
}

function unsupported(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /no such command|unknown command|bad command name|not supported|unsupported command/i.test(message);
}

export async function inspectRouterOs(router: Connection, secrets: string[]) {
  let api: RouterOSAPI | undefined;
  try {
    const { RouterOSAPI } = await import('node-routeros');
    api = new RouterOSAPI({
      host: router.host, port: router.port, user: router.username, password: router.password, timeout: 5,
    });
    api.on('error', () => {});
    await api.connect();
    const values = emptyValues();
    const readings = await Promise.all(sources.map(async ([id, titleAr, command]): Promise<Reading> => {
      const failed = (detailAr: string): Reading => ({ id, titleAr, state: 'failed', detailAr });
      try {
        const rows = await api!.write(command);
        if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
          return failed('استجابة RouterOS غير صالحة.');
        }
        let detailAr: string;
        switch (id) {
          case 'identity': {
            const name = rows[0]?.name;
            if (typeof name !== 'string' || !name.trim()) return failed('لم تُرجع القراءة اسم الجهاز.');
            detailAr = values.identity = redactSensitiveSecrets(name.trim(), secrets);
            break;
          }
          case 'radius': {
            values.radiusEntriesCount = rows.length;
            detailAr = `عدد المدخلات المسجّلة ${rows.length}.`;
            break;
          }
          case 'incoming': {
            const enabled = flag(rows[0]?.accept);
            if (enabled == null) return failed('تعذّر تحديد حالة استقبال الأوامر.');
            const port = Number(rows[0]?.port);
            values.incomingCoaEnabled = enabled;
            values.incomingCoaPort = Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
            detailAr = enabled ? 'الاستقبال مفعّل.' : 'الاستقبال معطّل.';
            break;
          }
          case 'hotspot': {
            const states = rows.map(row => flag(row['use-radius']));
            if (states.includes(null)) return failed('لم يُحدّد استخدام RADIUS في كل ملفات هوتسبوت.');
            values.hotspotRadiusProfilesCount = states.filter(Boolean).length;
            detailAr = `عدد الملفات المفعّلة ${values.hotspotRadiusProfilesCount}.`;
            break;
          }
        }
        return { id, titleAr, state: 'success', detailAr };
      } catch (error) {
        return unsupported(error)
          ? { id, titleAr, state: 'unsupported', detailAr: 'لا يدعم الجهاز أمر القراءة هذا.' }
          : failed('تعذّر تنفيذ القراءة. تحقّق من الاتصال وصلاحيات الحساب.');
      }
    }));
    return { ...values, ...summarize(readings, true) };
  } catch {
    return unavailableInspection('تعذّر فتح جلسة RouterOS موثّقة.');
  } finally {
    try { await api?.close(); } catch { /* The session may already be closed. */ }
  }
}
