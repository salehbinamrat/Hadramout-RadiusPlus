'use client';

import { useState, useEffect, useRef } from 'react';
import { Cloud, CheckCircle2, Circle, Copy, Check, ExternalLink, Globe, Server, RefreshCw, Save, AlertTriangle, Info, Terminal, Power, Play, Square, ToggleRight, ToggleLeft, Loader2, Wifi, WifiOff } from 'lucide-react';
import { apiAdmin } from '@/lib/api';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';

interface TunnelStatus {
  baseUrl: string;
  envNextauthUrl: string;
  envAppUrl: string;
  helperInstalled?: boolean;
  cloudflared: {
    installed: boolean | null;
    version: string;
    serviceStatus: 'active' | 'inactive' | 'failed' | 'not-installed' | 'activating' | 'deactivating' | 'reloading' | 'unknown';
    serviceEnabled: boolean | null;
    connections: number | null;
    tunnelConfig: { hasToken: boolean | null } | null;
  };
  nginx: { port: string | null };
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <button
      onClick={copy}
      className="absolute top-2 right-2 p-1.5 rounded-md bg-muted hover:bg-muted/80 text-muted-foreground hover:text-foreground transition-colors"
      title="نسخ"
    >
      {copied ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  );
}

function _CodeBlock({ code }: { code: string }) {
  return (
    <div className="relative mt-2">
      <pre className="bg-slate-900 dark:bg-black/60 text-green-600 dark:text-green-400 text-xs sm:text-sm rounded-lg p-3 pr-10 overflow-x-auto font-mono leading-relaxed border border-slate-700">
        <code>{code}</code>
      </pre>
      <CopyButton text={code} />
    </div>
  );
}

export default function CloudflareTunnelPage() {
  const queryClient = useQueryClient();
  const { data: status, isLoading: loading, isFetching, isError, refetch } = useApiQuery<TunnelStatus>('/api/admin/cloudflare-tunnel', {
    staleTime: 30000,
    queryOptions: {
      retry: 1,
      refetchIntervalInBackground: false,
      refetchInterval: query => query.state.status === 'error' ? 30000 :
        ['active','activating','deactivating','reloading'].includes(query.state.data?.cloudflared.serviceStatus ?? '') ? 10000 : 30000,
    },
  });
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [tunnelDomain, setTunnelDomain] = useState('');
  const [secure, setSecure] = useState(false);
  useEffect(() => { setSecure(window.location.protocol === 'https:') }, []);
  const [tunnelToken, setTunnelToken] = useState('');
  const [localPort, setLocalPort] = useState('');
  const domainEdited = useRef(false);
  const portEdited = useRef(false);
  const actionLock = useRef(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; msg: string } | null>(null);

  const showToast = (type: 'success' | 'error' | 'info', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 4000);
  };

  const loadStatus = () => {
    queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/admin/cloudflare-tunnel') });
  };

  useEffect(() => {
    if (status) {
      if (!domainEdited.current) {
        setTunnelDomain((status.baseUrl || '').replace(/^https?:\/\//, '').replace(/\/$/, ''));
      }
      if (!portEdited.current) {
        setLocalPort(status.nginx?.port || '');
      }
    }
  }, [status]);

  const doAction = async (action: string, extra?: Record<string, unknown>) => {
    if (actionLock.current || isError) return;
    actionLock.current = true;
    setActionLoading(action);
    try {
      const data = await apiAdmin<{ success?: boolean; message?: string; error?: string }>('/api/admin/cloudflare-tunnel', {
        method: 'POST', signal: AbortSignal.timeout(145_000),
        body: JSON.stringify({ action, ...extra }),
      });
      if (data.success !== false) {
        if (action === 'save_config') domainEdited.current = false;
        if (action === 'switch_nginx_port') portEdited.current = false;
        if (action === 'install_service' || action === 'save_config') setTunnelToken('');
        showToast('success', data.message || 'تم بنجاح');

      } else {
        showToast('error', data.error || 'فشل الإجراء');
      }
    } catch (err: unknown) {
      showToast('error', (err instanceof Error ? err.message : String(err)) || 'تعذر الاتصال بالخادم');
    } finally {
      actionLock.current = false;
      setActionLoading(null);
      loadStatus();
    }
  };

  const handleSaveConfig = async () => {
    if (!tunnelDomain.trim()) {
      showToast('error', 'أدخل نطاق النفق أولاً');
      return;
    }
    await doAction('save_config', {
      tunnelDomain: tunnelDomain.trim(),
      tunnelToken: tunnelToken.trim() || undefined,
    });
  };

  const cf = status?.cloudflared;
  const isInstalled = cf?.installed;
  const isActive = cf?.serviceStatus === 'active';
  const isAutoStart = cf?.serviceEnabled;

  const readyService = ['active','inactive','failed'].includes(cf?.serviceStatus ?? '');
  const busy = actionLoading !== null || isError;
  if (!loading && !status) {
    return <div role="alert" className="ao-card p-5 space-y-3">
      <p>تعذّر تحميل حالة نفق Cloudflare. تحقّق من الاتصال والصلاحيات.</p>
      <button className="underline" onClick={() => refetch()} disabled={isFetching}>إعادة المحاولة</button>
    </div>;
  }
  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <RefreshCw className="w-8 h-8 animate-spin text-brand-500" />
      </div>
    );
  }

  return (
    <div className="bg-background relative">
      <div className="relative z-10 space-y-6 max-w-3xl">
        {/* Header */}
        <div>
          <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground flex items-center gap-3 tracking-tight">
            <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><Cloud className="h-5 w-5" /></span>
            نفق Cloudflare
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">
            تابع حالة الخدمة واتصالاتها. تتطلب إجراءات التثبيت والتشغيل صلاحيات على الخادم.
          </p>
        </div>

        {/* Toast */}
        {toast && (
          <div className={`fixed top-4 right-4 z-50 p-3 rounded-lg shadow-lg border text-sm flex items-center gap-2 ${
            toast.type === 'success' ? 'bg-green-50 dark:bg-green-500/10 border-green-200 dark:border-green-500/30 text-green-700 dark:text-green-400' :
            toast.type === 'error' ? 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-400' :
            'bg-blue-50 dark:bg-blue-500/10 border-blue-200 dark:border-blue-500/30 text-blue-700 dark:text-blue-400'
          }`}>
            {toast.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            {toast.msg}
          </div>
        )}

        {isError && <p role="alert" className="text-sm text-destructive">تعذّر التحديث. تظهر آخر قراءة متاحة، أعد الفحص قبل التعديل.</p>}
        {/* Status Card */}
        <div className="bg-card border border-border rounded-xl p-4 space-y-4">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-brand-500" />
            <span className="font-semibold text-sm text-foreground">حالة نفق Cloudflare</span>
            <button onClick={() => refetch()} disabled={isFetching || !!actionLoading} aria-label="تحديث حالة النفق" className="ms-auto p-1 rounded hover:bg-muted transition-colors" title="تحديث">
              <RefreshCw className="w-3.5 h-3.5 text-muted-foreground" />
            </button>
          </div>

          {/* Status grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* cloudflared installed */}
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-muted/50">
              {isInstalled ? <CheckCircle2 className="w-4 h-4 text-green-500" /> : <Circle className="w-4 h-4 text-muted-foreground" />}
              <div>
                <div className="text-xs text-muted-foreground">cloudflared</div>
                <div className="text-sm font-medium text-foreground">
                  {isInstalled == null ? 'تعذّر التحقق' : isInstalled ? 'مثبّت' : 'غير مثبّت'}
                </div>
              </div>
            </div>

            {/* Service status */}
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-muted/50">
              {isActive ? <Wifi className="w-4 h-4 text-green-500" /> : <WifiOff className="w-4 h-4 text-muted-foreground" />}
              <div>
                <div className="text-xs text-muted-foreground">الخدمة</div>
                <div className="text-sm font-medium text-foreground">
                  {cf?.serviceStatus === 'active' && <span className="text-green-600 dark:text-green-400">نشطة</span>}
                  {cf?.serviceStatus === 'inactive' && <span className="text-amber-600 dark:text-amber-400">متوقفة</span>}
                  {cf?.serviceStatus === 'failed' && <span className="text-red-600 dark:text-red-400">فشلت</span>}
                  {cf?.serviceStatus === 'unknown' && <span>تعذّر التحقق</span>}
                  {cf?.serviceStatus === 'activating' && <span>جارٍ التشغيل</span>}
                  {cf?.serviceStatus === 'deactivating' && <span>جارٍ الإيقاف</span>}
                  {cf?.serviceStatus === 'reloading' && <span>جارٍ إعادة التحميل</span>}
                  {cf?.serviceStatus === 'not-installed' && <span className="text-muted-foreground">غير مثبّتة</span>}
                </div>
              </div>
            </div>

            {/* Auto-start */}
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-muted/50">
              {isAutoStart ? <ToggleRight className="w-4 h-4 text-green-500" /> : <ToggleLeft className="w-4 h-4 text-muted-foreground" />}
              <div>
                <div className="text-xs text-muted-foreground">التشغيل التلقائي عند الإقلاع</div>
                <div className="text-sm font-medium text-foreground">
                  {isAutoStart == null ? 'غير متاح' : isAutoStart ? 'مفعّل' : 'معطّل'}
                </div>
              </div>
            </div>

            {/* Connections */}
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-muted/50">
              <Globe className="w-4 h-4 text-brand-500" />
              <div>
                <div className="text-xs text-muted-foreground">اتصالات النفق الحالية</div>
                <div className="text-sm font-medium text-foreground">
                  {cf?.connections == null ? 'القياس غير متاح' : cf.connections}
                </div>
              </div>
            </div>
          </div>

          {isActive && cf?.connections === null && <p className="text-xs text-muted-foreground">الخدمة تعمل. تعذّرت قراءة عدد الاتصالات من مقاييس cloudflared المحلية.</p>}
          {isActive && cf?.connections === 0 && <p role="alert" className="text-sm text-amber-600">الخدمة تعمل دون اتصال نشط بشبكة Cloudflare.</p>}
          {/* Version */}
          {isInstalled && cf?.version && (
            <div className="text-xs text-muted-foreground font-mono pl-2">
              {cf.version}
            </div>
          )}

          {/* Current config */}
          <div className="space-y-1.5 text-xs font-mono border-t border-border pt-3">
            <div className="flex items-start gap-2">
              <span className="text-muted-foreground min-w-0 w-[42%] shrink-0">النطاق (baseUrl)</span>
              <span className={`text-foreground break-all ${status?.baseUrl ? '' : 'text-muted-foreground italic'}`}>
                {status?.baseUrl || 'غير محدد'}
              </span>
            </div>
            <div className="flex items-start gap-2">
              <span className="text-muted-foreground min-w-0 w-[42%] shrink-0">NEXTAUTH_URL</span>
              <span className={`break-all ${status?.envNextauthUrl ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground italic'}`}>
                {status?.envNextauthUrl || 'غير مضبوط'}
              </span>
            </div>
            <div className="flex items-start gap-2">
              <span className="text-muted-foreground min-w-0 w-[42%] shrink-0">منفذ Nginx</span>
              <span className="text-foreground">{status?.nginx?.port || 'غير محدد'}</span>
            </div>
            <div className="flex items-start gap-2">
              <span className="text-muted-foreground min-w-0 w-[42%] shrink-0">رمز الوصول</span>
              <span className={cf?.tunnelConfig?.hasToken ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground italic'}>
                {cf?.tunnelConfig?.hasToken == null ? 'تعذّر التحقق' : cf.tunnelConfig.hasToken ? 'ملف الرمز موجود' : 'لم يُعثر على ملف الرمز'}
              </span>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        {isInstalled && readyService && (
          <div className="flex flex-wrap gap-2">
            {isActive ? (
              <button
                onClick={() => doAction('stop')}
                disabled={busy}
                className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-red-500 hover:bg-red-600 text-white rounded-lg transition-colors disabled:opacity-50"
              >
                {actionLoading === 'stop' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Square className="w-4 h-4" />}
                إيقاف الخدمة
              </button>
            ) : (
              <button
                onClick={() => doAction('start')}
                disabled={busy}
                className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-success hover:bg-success/90 text-success-foreground rounded-lg transition-colors disabled:opacity-50"
              >
                {actionLoading === 'start' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                تشغيل الخدمة
              </button>
            )}
            <button
              onClick={() => doAction('restart')}
              disabled={busy}
              className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-amber-500 hover:bg-amber-600 text-white rounded-lg transition-colors disabled:opacity-50"
            >
              {actionLoading === 'restart' ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              إعادة التشغيل
            </button>
            <button
              onClick={() => doAction(isAutoStart ? 'disable' : 'enable')}
              disabled={busy || isAutoStart == null}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg transition-colors disabled:opacity-50 ${
                isAutoStart
                  ? 'bg-muted hover:bg-muted/80 text-foreground'
                  : 'bg-primary hover:bg-primary/90 text-primary-foreground'
              }`}
            >
              {actionLoading === 'enable' || actionLoading === 'disable' ? <Loader2 className="w-4 h-4 animate-spin" /> :
                isAutoStart ? <ToggleLeft className="w-4 h-4" /> : <ToggleRight className="w-4 h-4" />}
              {isAutoStart ? 'تعطيل التشغيل التلقائي' : 'تفعيل التشغيل التلقائي'}
            </button>
          </div>
        )}

        {status?.helperInstalled === false && (
          <div role="alert" className="rounded-xl bg-warning/10 text-foreground p-4 text-sm">
            أداة إدارة النفق غير مثبّتة. شغّل install-tunnel-helper.sh من نسخة موثوقة بصلاحيات مدير الخادم ثم حدّث الحالة.
          </div>
        )}
        {!secure && cf?.serviceStatus === 'not-installed' && (
          <div className="rounded-xl bg-primary/5 text-foreground border p-4 text-sm space-y-2">
            <p>بعد تثبيت cloudflared أدخل الرمز من طرفية الخادم بالأمر التالي لحمايته على اتصال HTTP. يمكنك أيضًا تسجيل الخدمة من اللوحة عبر HTTPS موثوق.</p>
            <code dir="ltr" className="block break-all">sudo /usr/local/sbin/hadramout-tunnel --enroll</code>
            <p>وجّه اسم النطاق في Cloudflare إلى منفذ Nginx المحلي. اختبر النفق قبل تغيير عنوان الدخول. لا يمرّ اتصال RADIUS عبر نفق الويب.</p>
          </div>
        )}
        {/* Install cloudflared (if not installed) */}
        {isInstalled === false && (
          <div className="bg-card border border-border rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-brand-500" />
              <span className="font-semibold text-sm text-foreground">تثبيت cloudflared</span>
            </div>
            <p className="text-sm text-muted-foreground">
              لم يُثبّت cloudflared على الخادم بعد. اضغط الزر أدناه للتثبيت التلقائي من إصدار Cloudflare الرسمي مع التحقق من بصمته على أجهزة AMD64 وARM64.
            </p>
            <button
              onClick={() => doAction('install')}
              disabled={busy}
              className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-brand-500 hover:brightness-110 text-white rounded-lg transition-colors disabled:opacity-50"
            >
              {actionLoading === 'install' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Terminal className="w-4 h-4" />}
              {actionLoading === 'install' ? 'جارٍ التثبيت…' : 'تثبيت cloudflared'}
            </button>
          </div>
        )}

        {/* Configuration Form */}
        <div className="bg-card border border-border rounded-xl p-4 space-y-4">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-brand-500" />
            <span className="font-semibold text-sm text-foreground">إعدادات النفق</span>
          </div>

          {/* Domain input */}
          <div className="space-y-2">
            <label className="text-sm font-medium text-foreground">النطاق أو النطاق الفرعي للنفق</label>
            <div dir="ltr" className="flex gap-2">
              <div className="flex items-center px-3 bg-muted border border-r-0 border-border rounded-l-lg text-sm text-muted-foreground select-none">
                https://
              </div>
              <input
                type="text"
                value={tunnelDomain}
                disabled={!!actionLoading}
                onChange={e => { domainEdited.current = true; setTunnelDomain(e.target.value.replace(/^https?:\/\//i, '').replace(/\/$/, '')); }}
                placeholder="radius.example.com"
                className="flex-1 px-3 py-2 text-sm bg-background border border-border rounded-r-lg focus:outline-none focus:ring-2 focus:ring-primary/30 font-mono"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              سيُحفظ النطاق باعتباره <code className="bg-muted px-1 rounded">baseUrl</code> ويُحدّث <code className="bg-muted px-1 rounded">NEXTAUTH_URL</code> في جميع ملفات .env
            </p>
          </div>

          {secure && <div className="space-y-2">
            <label className="text-sm font-medium text-foreground">رمز وصول النفق (اختياري)</label>
            <input type="password" autoComplete="off"
              dir="ltr" disabled={!!actionLoading} value={tunnelToken}
              onChange={e => setTunnelToken(e.target.value)}
              placeholder="ألصق رمز النفق هنا"
              className="w-full px-3 py-2 text-sm bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30 font-mono text-xs"
            />
            <p className="text-xs text-muted-foreground">
              الرمز من لوحة Cloudflare Zero Trust. يُحفظ في <code className="bg-muted px-1 rounded">/etc/cloudflared/token</code>.
              حفظ الملف وحده لا يغيّر الرمز الذي تستخدمه الخدمة. اترك الحقل فارغاً للاحتفاظ بالملف الحالي.
            </p>
          </div>}

          {/* Local port */}
          <div className="space-y-2">
            <label className="text-sm font-medium text-foreground">المنفذ المحلي (Nginx)</label>
            <div className="flex gap-2">
              <select
                value={localPort}
                disabled={!!actionLoading || !status?.nginx?.port} onChange={e => { portEdited.current = true; setLocalPort(e.target.value); }}
                className="px-3 py-2 text-sm bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30"
              >
                <option value="" disabled>تعذّر تحديد المنفذ</option>
                <option value="8080">8080 (موصى به للنفق)</option>
                <option value="80">80 (اتصال HTTP مباشر)</option>
              </select>
              {status?.nginx?.port && status.nginx.port !== localPort && (
                <button
                  onClick={() => doAction('switch_nginx_port', { port: localPort })}
                  disabled={busy}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-amber-500 hover:bg-amber-600 text-white rounded-lg transition-colors disabled:opacity-50"
                >
                  {actionLoading === 'switch_nginx_port' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
                  التبديل إلى {localPort}
                </button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {status?.nginx?.port ? 'تغيير المنفذ إجراء مستقل عن حفظ النطاق. طابقه مع إعداد النفق في Cloudflare.' : 'تعذّر تأكيد المنفذ الحالي. راجع إعدادات Nginx قبل التبديل.'}
            </p>
          </div>

          {/* Save button */}
          <button
            onClick={handleSaveConfig}
            disabled={busy || !tunnelDomain.trim()}
            className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-brand-500 hover:brightness-110 text-white rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {actionLoading === 'save_config' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {actionLoading === 'save_config' ? 'جارٍ الحفظ…' : 'حفظ الإعدادات'}
          </button>
        </div>

        {/* Install as service (if installed but not as service) */}
        {isInstalled && cf?.serviceStatus === 'not-installed' && (
          <div className="bg-card border border-border rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Power className="w-4 h-4 text-brand-500" />
              <span className="font-semibold text-sm text-foreground">تثبيت كخدمة systemd</span>
            </div>
            <p className="text-sm text-muted-foreground">
              سجّل الخدمة بالرمز المحفوظ، أو أدخل رمزًا جديدًا في حقل رمز الوصول عند الاتصال عبر HTTPS.
            </p>
            <div className="space-y-2">
              <button
                onClick={() => doAction('install_service', { tunnelToken: tunnelToken.trim() })}
                disabled={busy || (!tunnelToken.trim() && !cf.tunnelConfig?.hasToken)}
                className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-success hover:bg-success/90 text-success-foreground rounded-lg transition-colors disabled:opacity-50"
              >
                {actionLoading === 'install_service' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Power className="w-4 h-4" />}
                تثبيت الخدمة
              </button>
            </div>
          </div>
        )}

        {/* Quick test */}
        {tunnelDomain && (
          <div className="bg-card border border-border rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-brand-500" />
              <span className="font-semibold text-sm text-foreground">اختبار الوصول</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <a
                href={`https://${tunnelDomain}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-brand-500 hover:brightness-110 text-white rounded-lg transition-colors"
              >
                <ExternalLink className="w-4 h-4" />
                فتح <bdi dir="ltr">https://{tunnelDomain}</bdi>
              </a>
              <a
                href={`https://${tunnelDomain}/api/health`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-muted hover:bg-muted/80 text-foreground rounded-lg transition-colors"
              >
                <Server className="w-4 h-4" />
                اختبار سلامة API
              </a>
            </div>
          </div>
        )}

        {/* Info card */}
        <div className="bg-blue-50 dark:bg-blue-500/5 border border-blue-200 dark:border-blue-500/20 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-blue-500" />
            <span className="font-semibold text-sm text-foreground">دليل إعداد نفق Cloudflare</span>
          </div>
          <ol className="text-xs text-muted-foreground space-y-1.5 list-decimal list-inside">
            <li>أنشئ نفقاً في <a href="https://one.dash.cloudflare.com/" target="_blank" rel="noopener noreferrer" className="text-blue-500 hover:underline inline-flex items-center gap-0.5">Cloudflare Zero Trust <ExternalLink className="w-3 h-3" /></a> → Networks → Tunnels → Create tunnel</li>
            <li>اختر طريقة التثبيت Cloudflared وانسخ رمز النفق</li>
            <li>ألصق رمز النفق في الحقل أعلاه واضغط «تثبيت الخدمة»</li>
            <li>أضف اسم مضيف عاماً في لوحة Cloudflare ووجّهه إلى <code className="bg-muted px-1 rounded">http://localhost:{status?.nginx?.port || '…'}</code></li>
            <li>أدخل النطاق الفرعي في الحقل أعلاه واضغط «حفظ الإعدادات»</li>
            <li>اضغط «تشغيل الخدمة» إن لم تكن قيد التشغيل</li>
          </ol>
        </div>

        {/* Links */}
        <div className="flex flex-wrap gap-3 pt-2">
          <a
            href="https://one.dash.cloudflare.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-brand-500 hover:text-brand-600 dark:text-brand-400 hover:underline"
          >
            <ExternalLink className="w-3 h-3" />
            لوحة Cloudflare Zero Trust
          </a>
          <a
            href="https://developers.cloudflare.com/tunnel/observability/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-brand-500 hover:text-brand-600 dark:text-brand-400 hover:underline"
          >
            <ExternalLink className="w-3 h-3" />
            وثائق نفق Cloudflare
          </a>
        </div>
      </div>
    </div>
  );
}
