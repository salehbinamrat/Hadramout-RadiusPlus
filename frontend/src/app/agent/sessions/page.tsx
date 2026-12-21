'use client';
import { createContext, useCallback, useContext, useState, useEffect, type ReactNode } from 'react';
import { useVisibleRead } from '@/hooks/useVisibleRead';
import { formatWIB } from '@/lib/timezone';
import { useTranslation } from '@/hooks/useTranslation';
import { apiAgent, ApiError } from '@/lib/api';
import {
  Wifi,
  WifiOff,
  Users,
  Activity,
  RefreshCcw,
  Search,
} from 'lucide-react';

type Session = {
  id: string;
  username: string;
  framedIpAddress: string;
  callingStationId: string;
  acctStartTime: string | null;
  durationFormatted: string;
  uploadFormatted: string;
  downloadFormatted: string;
  expiresAt: string | null;
  profileName: string;
  routerName: string;
};

type Page = {
  sessions: Session[];
  stats: { total: number; upload: string | null; download: string | null };
  partial: boolean;
  nextCursor: string | null;
};

type Selection = { search: string; anchors: string[] };

function useSessionPage(selection: Selection) {
  const read = useCallback(async (signal: AbortSignal) => {
    const data = await apiAgent<Page>('/api/agent/sessions', {
      method: 'POST', signal,
      body: JSON.stringify({ search: selection.search.trim(), after: selection.anchors.at(-1), limit: 50 }),
    });
    if (!Array.isArray(data?.sessions) || !Number.isSafeInteger(data.stats?.total) ||
        data.sessions.length > 50 || data.stats.total < data.sessions.length ||
        (data.nextCursor !== null && typeof data.nextCursor !== 'string')) throw new Error();
    return data;
  }, [selection]);
  const delay = selection.search.trim() && !selection.anchors.length ? 300 : 0;
  const result = useVisibleRead(read, 30000, delay);
  const error = result?.error;
  if (!error) return result && { data: result.data, error: undefined };
  return { data: undefined, error: error instanceof ApiError && [403, 409, 429].includes(error.status)
    ? error.message : 'تعذّر تحميل الجلسات. تحقّق من الاتصال وحاول مجددًا.' };
}

// Keep the one-second clock out of the search controls and the list itself.
const Clock = createContext(0);
function SessionClock({ children }: { children: ReactNode }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let tick: ReturnType<typeof setInterval>;
    const resume = () => {
      clearInterval(tick);
      if (document.hidden) return;
      setNow(Date.now());
      tick = setInterval(() => setNow(Date.now()), 1000);
    };
    resume();
    document.addEventListener('visibilitychange', resume);
    return () => {
      clearInterval(tick);
      document.removeEventListener('visibilitychange', resume);
    };
  }, []);
  return <Clock.Provider value={now}>{children}</Clock.Provider>;
}

function Duration({ session }: { session: Session }) {
  const now = useContext(Clock);
  const date = session.expiresAt ?? session.acctStartTime;
  if (!date || !Number.isFinite(Date.parse(date))) return <>{session.durationFormatted}</>;
  const delta = session.expiresAt ? Date.parse(date) - now : now - Date.parse(date);
  const seconds = Math.max(0, Math.floor(delta / 1000));
  const time = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
  return <>{session.expiresAt ? 'متبقٍ ' : ''}<bdi>{time}</bdi></>;
}

function formatBytes(value: string | null) {
  if (value == null) return '—';
  const bytes = Number(value);
  if (bytes === 0) return '0 B';
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return parseFloat((bytes / Math.pow(1024, i)).toFixed(2)) + ' ' + sizes[i];
}

export default function AgentSessionsPage() {
  const { t } = useTranslation();
  const [selection, setSelection] = useState<Selection>({ search: '', anchors: [] });
  const { search: searchQuery, anchors } = selection;
  const result = useSessionPage(selection);
  const data = result?.data;
  const stats = data?.stats;
  const sessions = data?.sessions ?? [];
  const next = data?.nextCursor;
  const go = (stack: string[]) => setSelection({ search: searchQuery, anchors: stack });

  const formatLocal = (date: Date | string | null, formatStr: string) => {
    if (!date) return '-';
    try {
      return formatWIB(date, formatStr);
    } catch {
      return '-';
    }
  };

  return (
    <div className="p-4 lg:p-6 space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl lg:text-2xl font-bold text-foreground">{t('agent.portal.onlineSessions')}</h1>
          <p className="text-xs lg:text-sm text-muted-foreground mt-1">{t('agent.portal.activeVouchers')}</p>
        </div>
        <button
          aria-label="تحديث الجلسات"
          disabled={!result}
          onClick={() => go(anchors)}
          className="flex items-center gap-2 px-4 py-2 bg-muted/50 hover:bg-slate-200 dark:hover:bg-slate-700 border border-border rounded-xl text-muted-foreground transition"
        >
          <RefreshCcw className="h-4 w-4" />
          <span className="hidden lg:inline">{t('agent.portal.refresh')}</span>
        </button>
      </div>

      <div className="ao-card p-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground/70" />
          <input
            type="search" maxLength={64} autoComplete="off"
            aria-label="البحث برمز الكرت أو IP أو MAC"
            placeholder={t('agent.portal.searchSession') + '...'}
            value={searchQuery}
            onChange={e => setSelection({ search: e.target.value, anchors: [] })}
            className="w-full pl-10 pr-4 py-2.5 text-sm bg-card border border-border rounded-[10px] text-foreground focus:border-primary dark:focus:border-primary outline-none hover:border-primary/40"
          />
        </div>
      </div>

      {!result && <p role="status" className="p-6 text-center">{t('agent.portal.loadingSessions')}…</p>}
      {result?.error && <div role="alert" className="ao-card p-5 space-y-3">
        <p>{result.error}</p>
        <button className="rounded-lg border px-4 py-2" onClick={() => go([])}>
          {anchors.length ? 'العودة للصفحة الأولى' : 'إعادة المحاولة'}
        </button>
      </div>}
      {data?.partial && <p role="status">تظهر جلسات العناوين المؤكدة فقط. راجع تعارض عناوين الراوتر مع الإدارة.</p>}
      {stats && <>
      {/* Statistics */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-card rounded-xl border border-cyan-200 dark:border-cyan-500/20 p-4 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-cyan-50 dark:bg-cyan-500/20 rounded-lg flex items-center justify-center">
              <Users className="h-6 w-6 text-cyan-600 dark:text-cyan-400" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{t('agent.portal.totalSessions')}</p>
              <p className="text-2xl font-bold text-foreground">{stats.total}</p>
            </div>
          </div>
        </div>

        <div className="bg-card rounded-xl border border-emerald-200 dark:border-emerald-500/20 p-4 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-emerald-50 dark:bg-emerald-500/20 rounded-lg flex items-center justify-center">
              <Activity className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{t('agent.portal.totalUpload')}</p>
              <p className="text-2xl font-bold text-foreground">{formatBytes(stats.upload)}</p>
            </div>
          </div>
        </div>

        <div className="bg-card rounded-xl border border-pink-200 dark:border-pink-500/20 p-4 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-pink-50 dark:bg-pink-500/20 rounded-lg flex items-center justify-center">
              <Activity className="h-6 w-6 text-pink-600 dark:text-pink-400" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">{t('agent.portal.totalDownload')}</p>
              <p className="text-2xl font-bold text-foreground">{formatBytes(stats.download)}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Search */}
      {(stats.upload === null || stats.download === null) &&
        <p className="text-xs text-muted-foreground">الشرطة تعني أن بعض عدادات الجلسات لم تصل بعد.</p>}
      <nav aria-label="صفحات الجلسات" className="flex flex-wrap items-center gap-2 text-sm">
        <span className="me-auto">صفحة {anchors.length + 1} · {sessions.length} من {stats.total}</span>
        <button className="rounded-lg border px-3 py-2 disabled:opacity-50" disabled={!anchors.length} onClick={() => go([])}>الأولى</button>
        <button className="rounded-lg border px-3 py-2 disabled:opacity-50" disabled={!anchors.length} onClick={() => go(anchors.slice(0,-1))}>السابقة</button>
        <button className="rounded-lg border px-3 py-2 disabled:opacity-50" disabled={!next} onClick={() => next && go([...anchors,next])}>التالية</button>
      </nav>
      <SessionClock>
      {/* Sessions List */}
      <div className="bg-card rounded-2xl border border-border overflow-hidden shadow-sm">
        <div className="px-5 py-4 border-b border-border">
          <h2 className="text-base font-bold text-foreground flex items-center gap-2">
            <Wifi className="h-5 w-5 text-emerald-500 dark:text-emerald-400" />
            {t('agent.portal.activeSessions')} ({sessions.length})
          </h2>
        </div>

        {/* Mobile Card View */}
        <div className="block md:hidden divide-y divide-slate-100 dark:divide-slate-700">
          {sessions.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <WifiOff className="h-10 w-10 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
              <p className="text-sm text-muted-foreground">
                {searchQuery ? t('agent.portal.noSearchResults') : t('agent.portal.noActiveSessions')}
              </p>
            </div>
          ) : (
            sessions.map((session) => (
              <div key={session.id} className="p-3 space-y-2 hover:bg-slate-50 dark:hover:bg-slate-700/30 transition">
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 bg-green-400 rounded-full animate-pulse flex-shrink-0 mt-1" />
                    <div className="min-w-0">
                      <p className="font-mono font-bold text-sm text-foreground truncate">{session.username}</p>
                      <p className="text-[11px] text-muted-foreground">{session.profileName || '-'} · {session.routerName || '-'}</p>
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-slate-600 dark:text-white whitespace-nowrap">
                    <Duration session={session} />
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground/70">IP:</span>
                    <span className="font-mono text-foreground">{session.framedIpAddress || '-'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground/70">MAC:</span>
                    <span className="font-mono text-muted-foreground truncate ml-1">{session.callingStationId || '-'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground/70">↑ UL:</span>
                    <span className="text-emerald-600 dark:text-emerald-400 font-medium">{session.uploadFormatted}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground/70">↓ DL:</span>
                    <span className="text-pink-600 dark:text-pink-400 font-medium">{session.downloadFormatted}</span>
                  </div>
                  <div className="col-span-2 flex justify-between">
                    <span className="text-muted-foreground/70">البدء:</span>
                    <span className="text-muted-foreground">{session.acctStartTime ? formatLocal(session.acctStartTime, 'dd MMM HH:mm') : '-'}</span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Desktop Table */}
        <div className="overflow-x-auto hidden md:block">
          <table className="ao-table w-full">
            <thead className="bg-input/50">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-bold text-muted-foreground">{t('agent.portal.username')}</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-muted-foreground">{t('agent.portal.profile')}</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-muted-foreground">{t('agent.portal.router')}</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-muted-foreground">{t('agent.portal.ipAddress')}</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-muted-foreground">{t('agent.portal.macAddress')}</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-muted-foreground">{t('agent.portal.upload')}</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-muted-foreground">{t('agent.portal.download')}</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-muted-foreground">{t('agent.portal.duration')}</th>
                <th className="px-4 py-3 text-left text-xs font-bold text-muted-foreground">{t('agent.portal.startTime')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {sessions.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center">
                    <div className="flex flex-col items-center justify-center">
                      <WifiOff className="h-12 w-12 text-slate-300 dark:text-slate-600 mb-3" />
                      <p className="text-sm text-muted-foreground">
                        {searchQuery ? t('agent.portal.noSearchResults') : t('agent.portal.noActiveSessions')}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                sessions.map((session) => (
                  <tr key={session.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition">
                    <td className="px-4 py-3">
                      <p className="font-mono font-bold text-sm text-foreground">{session.username}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {session.profileName || '-'}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {session.routerName || '-'}
                    </td>
                    <td className="px-4 py-3 text-xs text-foreground font-mono">{session.framedIpAddress || '-'}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground font-mono">{session.callingStationId || '-'}</td>
                    <td className="px-4 py-3 text-xs text-emerald-600 dark:text-emerald-400">{session.uploadFormatted}</td>
                    <td className="px-4 py-3 text-xs text-pink-600 dark:text-pink-400">{session.downloadFormatted}</td>
                    <td className="px-4 py-3 text-xs text-foreground">
                      <Duration session={session} />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {session.acctStartTime ? formatLocal(session.acctStartTime, 'dd MMM HH:mm') : '-'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      </SessionClock>
      </>}
    </div>
  );
}

