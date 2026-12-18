'use client';

import { useState, useEffect } from 'react';
import { Cloud, CheckCircle2, Circle, Copy, Check, ExternalLink, Globe, Server, RefreshCw, Save, AlertTriangle, Info, Terminal, Power, Play, Square, ToggleRight, ToggleLeft, Loader2, Wifi, WifiOff } from 'lucide-react';
import { apiAdmin } from '@/lib/api';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';

interface TunnelStatus {
  baseUrl: string;
  envNextauthUrl: string;
  envAppUrl: string;
  cloudflared: {
    installed: boolean;
    version: string;
    serviceStatus: 'active' | 'inactive' | 'failed' | 'not-installed';
    serviceEnabled: boolean;
    connections: number;
    tunnelConfig: { hasToken: boolean; tokenPreview: string } | null;
  };
  nginx: { port: string };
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
      title="Copy"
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
  const { data: status, isLoading: loading, refetch } = useApiQuery<TunnelStatus>('/api/admin/cloudflare-tunnel', {
    staleTime: 30000,
    queryOptions: {
      refetchInterval: (query) => query.state.data?.cloudflared?.serviceStatus === 'active' ? 10000 : false,
    },
  });
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [tunnelDomain, setTunnelDomain] = useState('');
  const [tunnelToken, setTunnelToken] = useState('');
  const [localPort, setLocalPort] = useState('8080');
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
      if (status.baseUrl) {
        setTunnelDomain(status.baseUrl.replace(/^https?:\/\//, '').replace(/\/$/, ''));
      }
      if (status.nginx?.port) {
        setLocalPort(String(status.nginx.port));
      }
    }
  }, [status]);

  const doAction = async (action: string, extra?: Record<string, unknown>) => {
    setActionLoading(action);
    try {
      const data = await apiAdmin<{ success?: boolean; message?: string; error?: string }>('/api/admin/cloudflare-tunnel', {
        method: 'POST',
        body: JSON.stringify({ action, ...extra }),
      });
      if (data.success !== false) {
        showToast('success', data.message || 'تم بنجاح');
        loadStatus();
      } else {
        showToast('error', data.error || 'فشل الإجراء');
      }
    } catch (err: unknown) {
      showToast('error', (err instanceof Error ? err.message : String(err)) || 'تعذر الاتصال بالخادم');
    } finally {
      setActionLoading(null);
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
      localPort,
    });
    setTunnelToken(''); // Clear token after save for security
  };

  const cf = status?.cloudflared;
  const isInstalled = cf?.installed;
  const isActive = cf?.serviceStatus === 'active';
  const isAutoStart = cf?.serviceEnabled;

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
            إعداد نفق Cloudflare من لوحة الإدارة مباشرة دون استخدام SSH يدوياً.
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

        {/* Status Card */}
        <div className="bg-card border border-border rounded-xl p-4 space-y-4">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-brand-500" />
            <span className="font-semibold text-sm text-foreground">حالة نفق Cloudflare</span>
            <button onClick={() => refetch()} className="ms-auto p-1 rounded hover:bg-muted transition-colors" title="تحديث">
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
                  {isInstalled ? 'مثبّت' : 'غير مثبّت'}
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
                  {isAutoStart ? 'مفعّل' : 'معطّل'}
                </div>
              </div>
            </div>

            {/* Connections */}
            <div className="flex items-center gap-2 p-2.5 rounded-lg bg-muted/50">
              <Globe className="w-4 h-4 text-brand-500" />
              <div>
                <div className="text-xs text-muted-foreground">اتصالات النفق</div>
                <div className="text-sm font-medium text-foreground">
                  {cf?.connections || 0} نشط
                </div>
              </div>
            </div>
          </div>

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
              <span className="text-foreground">{status?.nginx?.port || '80'}</span>
            </div>
            <div className="flex items-start gap-2">
              <span className="text-muted-foreground min-w-0 w-[42%] shrink-0">رمز الوصول</span>
              <span className={cf?.tunnelConfig?.hasToken ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground italic'}>
                {cf?.tunnelConfig?.hasToken ? `محفوظ (${cf.tunnelConfig.tokenPreview})` : 'غير مضبوط'}
              </span>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        {isInstalled && (
          <div className="flex flex-wrap gap-2">
            {isActive ? (
              <button
                onClick={() => doAction('stop')}
                disabled={actionLoading === 'stop'}
                className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-red-500 hover:bg-red-600 text-white rounded-lg transition-colors disabled:opacity-50"
              >
                {actionLoading === 'stop' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Square className="w-4 h-4" />}
                Stop Service
              </button>
            ) : (
              <button
                onClick={() => doAction('start')}
                disabled={actionLoading === 'start'}
                className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-success hover:bg-success/90 text-success-foreground rounded-lg transition-colors disabled:opacity-50"
              >
                {actionLoading === 'start' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                Start Service
              </button>
            )}
            <button
              onClick={() => doAction('restart')}
              disabled={actionLoading === 'restart'}
              className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-amber-500 hover:bg-amber-600 text-white rounded-lg transition-colors disabled:opacity-50"
            >
              {actionLoading === 'restart' ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              Restart
            </button>
            <button
              onClick={() => doAction(isAutoStart ? 'disable' : 'enable')}
              disabled={actionLoading === 'enable' || actionLoading === 'disable'}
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

        {/* Install cloudflared (if not installed) */}
        {!isInstalled && (
          <div className="bg-card border border-border rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-brand-500" />
              <span className="font-semibold text-sm text-foreground">تثبيت cloudflared</span>
            </div>
            <p className="text-sm text-muted-foreground">
              لم يُثبّت cloudflared على الخادم بعد. اضغط الزر أدناه للتثبيت التلقائي عبر مدير الحزم apt.
            </p>
            <button
              onClick={() => doAction('install')}
              disabled={actionLoading === 'install'}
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
                onChange={e => setTunnelDomain(e.target.value.replace(/^https?:\/\//, '').replace(/\/$/, ''))}
                placeholder="radius.salfa.my.id"
                className="flex-1 px-3 py-2 text-sm bg-background border border-border rounded-r-lg focus:outline-none focus:ring-2 focus:ring-primary/30 font-mono"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              سيُحفظ النطاق باعتباره <code className="bg-muted px-1 rounded">baseUrl</code> ويُحدّث <code className="bg-muted px-1 rounded">NEXTAUTH_URL</code> في جميع ملفات .env
            </p>
          </div>

          {/* Token input */}
          <div className="space-y-2">
            <label className="text-sm font-medium text-foreground">رمز وصول النفق (اختياري)</label>
            <textarea
              dir="ltr" value={tunnelToken}
              onChange={e => setTunnelToken(e.target.value)}
              placeholder="eyJhIjoi..."
              rows={3}
              className="w-full px-3 py-2 text-sm bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30 font-mono text-xs"
            />
            <p className="text-xs text-muted-foreground">
              الرمز من لوحة Cloudflare Zero Trust. يُحفظ في <code className="bg-muted px-1 rounded">/etc/cloudflared/token</code>.
              اترك الحقل فارغاً إذا كان هناك رمز محفوظ.
            </p>
          </div>

          {/* Local port */}
          <div className="space-y-2">
            <label className="text-sm font-medium text-foreground">المنفذ المحلي (Nginx)</label>
            <div className="flex gap-2">
              <select
                value={localPort}
                onChange={e => setLocalPort(e.target.value)}
                className="px-3 py-2 text-sm bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30"
              >
                <option value="8080">8080 (موصى به للنفق)</option>
                <option value="80">80 (اتصال HTTP مباشر)</option>
              </select>
              {status?.nginx?.port && status.nginx.port !== localPort && (
                <button
                  onClick={() => doAction('switch_nginx_port', { port: localPort })}
                  disabled={actionLoading === 'switch_nginx_port'}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-amber-500 hover:bg-amber-600 text-white rounded-lg transition-colors disabled:opacity-50"
                >
                  {actionLoading === 'switch_nginx_port' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
                  التبديل إلى {localPort}
                </button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              منفذ Nginx الذي يوجّه النفق الطلبات إليه. استخدم 8080 إذا كان النفق موجهاً إلى Nginx.
            </p>
          </div>

          {/* Save button */}
          <button
            onClick={handleSaveConfig}
            disabled={actionLoading === 'save_config' || !tunnelDomain.trim()}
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
              تم تثبيت cloudflared لكنه غير مسجل كخدمة systemd. أدخل رمز النفق لتثبيت الخدمة.
            </p>
            <div className="space-y-2">
              <textarea
                dir="ltr" value={tunnelToken}
                onChange={e => setTunnelToken(e.target.value)}
                placeholder="eyJhIjoi..."
                rows={3}
                className="w-full px-3 py-2 text-sm bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30 font-mono text-xs"
              />
              <button
                onClick={() => doAction('install_service', { tunnelToken: tunnelToken.trim() })}
                disabled={actionLoading === 'install_service' || !tunnelToken.trim()}
                className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-success hover:bg-success/90 text-success-foreground rounded-lg transition-colors disabled:opacity-50"
              >
                {actionLoading === 'install_service' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Power className="w-4 h-4" />}
                Install Service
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
            <li>أضف اسم مضيف عاماً في لوحة Cloudflare ووجّهه إلى <code className="bg-muted px-1 rounded">http://localhost:8080</code></li>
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
            href="https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/"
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
