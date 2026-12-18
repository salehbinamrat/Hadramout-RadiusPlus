'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Smartphone, Download, Shield, Wifi, Users, UserCheck,
  CheckCircle2, XCircle, Clock, AlertTriangle, RefreshCw,
  Terminal, Copy, Check, HardDrive, ChevronDown,
  Package, Globe, Upload, ImageIcon, Bell, Trash2, HandCoins,
} from 'lucide-react';
import { apiAdmin, buildUrl } from '@/lib/api';
import { showError } from '@/lib/sweetalert';
import { useApiQuery } from '@/lib/api/hooks';
import { formatWIB } from '@/lib/timezone';
import { APK_ROLES, APK_ROLE_LABELS, isApkBuildStatus, apkBuildActionAllowed } from '@/lib/apk-build-status';

// ─── types ────────────────────────────────────────────────────────────────────

interface EnvStatus {
  ready: boolean;
  java: boolean;
  javaVersion?: string;
  androidSdk: boolean;
  androidHome?: string;
}

interface BuildStatus {
  status: 'idle' | 'building' | 'done' | 'failed' | 'stale';
  startedAt?: string;
  finishedAt?: string;
  appName?: string;
  url?: string;
  apkSize?: number;
  apkAvailable?: boolean;
  error?: string;
}

// ─── constants ────────────────────────────────────────────────────────────────

const ROLES = [
  {
    key: 'admin',
    label: 'تطبيق الإدارة',
    description: 'إدارة الفوترة والمشتركين والمالية وإعدادات النظام.',
    icon: <Shield className="w-5 h-5" />,
    gradient: 'from-blue-600 to-blue-800',
    border: 'border-blue-500/30',
    iconBg: 'bg-blue-500/20 text-blue-400',
    btn: 'from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600',
    pathSuffix: '/admin',
  },
  {
    key: 'customer',
    label: 'تطبيق المشترك',
    description: 'عرض الفواتير وسجل المدفوعات وبيانات الاشتراك.',
    icon: <Users className="w-5 h-5" />,
    gradient: 'from-[#800020] to-[#5c0017]',
    border: 'border-cyan-500/30',
    iconBg: 'bg-cyan-500/20 text-primary',
    btn: 'from-[#800020] to-[#650d27] hover:from-[#941538] hover:to-[#7d1030]',
    pathSuffix: '/customer',
  },
  {
    key: 'collector',
    label: 'تطبيق المحصل',
    description: 'التحصيل وتسجيل المدفوعات ووعود السداد ومتابعة الإيداعات وطباعة الفواتير وإرسال إثبات السداد.',
    icon: <HandCoins className="w-5 h-5" />,
    gradient: 'from-emerald-600 to-emerald-800',
    border: 'border-emerald-500/30',
    iconBg: 'bg-emerald-500/20 text-emerald-400',
    btn: 'from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600',
    pathSuffix: '/collector',
  },
  {
    key: 'technician',
    label: 'تطبيق الفني',
    description: 'إدارة التركيب والتذاكر ومواعيد الزيارات الميدانية.',
    icon: <Wifi className="w-5 h-5" />,
    gradient: 'from-emerald-600 to-emerald-800',
    border: 'border-emerald-500/30',
    iconBg: 'bg-emerald-500/20 text-emerald-400',
    btn: 'from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600',
    pathSuffix: '/technician',
  },
  {
    key: 'agent',
    label: 'تطبيق الموزع',
    description: 'إدارة الموزعين والإحالات والعمولات والمتابعة.',
    icon: <UserCheck className="w-5 h-5" />,
    gradient: 'from-primary to-violet-800',
    border: 'border-border',
    iconBg: 'bg-primary/10 text-primary',
    btn: 'from-primary to-violet-700 hover:from-primary hover:to-primary',
    pathSuffix: '/agent',
  },

] as const;

type RoleKey = typeof ROLES[number]['key'];

// ─── helpers ─────────────────────────────────────────────────────────────────

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(iso?: string) {
  if (!iso) return '-';
  return formatWIB(iso, 'dd MMM yyyy HH:mm');
}

// ─── CopyButton ───────────────────────────────────────────────────────────────

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      aria-label="نسخ الأمر" onClick={async () => {
        try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); }
        catch { showError('تعذر النسخ التلقائي؛ انسخ النص يدويًا.'); }
      }}
      className="p-1 rounded text-muted-foreground hover:text-foreground transition-colors"
    >
      {copied ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  );
}

// ─── EnvBanner ────────────────────────────────────────────────────────────────

function EnvBanner({ env, onRecheck }: { env: EnvStatus; onRecheck: () => void }) {
  const [showSetup, setShowSetup] = useState(!env.ready);

  const installCmd = `apt-get update && apt-get install -y openjdk-17-jdk wget unzip && \\
mkdir -p /opt/android/cmdline-tools && \\
wget -q https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip -O /tmp/cmdtools.zip && \\
unzip -q /tmp/cmdtools.zip -d /opt/android/cmdline-tools && \\
mv /opt/android/cmdline-tools/cmdline-tools /opt/android/cmdline-tools/latest && \\
yes | /opt/android/cmdline-tools/latest/bin/sdkmanager --licenses && \\
/opt/android/cmdline-tools/latest/bin/sdkmanager "platforms;android-34" "build-tools;34.0.0" && \\
echo 'export ANDROID_HOME=/opt/android' >> /etc/environment && \\
echo 'تم بنجاح!'`;

  if (env.ready) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
        <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
        <div className="flex-1 text-sm text-emerald-800 dark:text-emerald-300">
          <span className="font-semibold">بيئة البناء جاهزة.</span>{' '}
          <span className="text-emerald-800 dark:text-emerald-200/70">Java {env.javaVersion} · Android SDK في {env.androidHome}</span>
        </div>
        <button onClick={onRecheck} className="text-emerald-400 hover:text-emerald-800 dark:text-emerald-300" aria-label="إعادة الفحص">
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 overflow-hidden">
      <div className="flex items-start gap-3 px-4 py-3">
        <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 flex-shrink-0 mt-0.5" />
        <div className="flex-1">
          <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">بيئة البناء غير جاهزة</p>
          <div className="flex gap-4 mt-1 text-xs text-amber-800 dark:text-amber-200/70">
            <span>{env.java ? '✓' : '✗'} Java {env.java ? env.javaVersion : '(غير متوفر)'}</span>
            <span>{env.androidSdk ? '✓' : '✗'} Android SDK</span>
          </div>
        </div>
        <button
          onClick={() => setShowSetup(!showSetup)}
          className="text-xs text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:text-amber-300 flex items-center gap-1 whitespace-nowrap"
        >
          طريقة التثبيت <ChevronDown className={`w-3 h-3 transition-transform ${showSetup ? 'rotate-180' : ''}`} />
        </button>
        <button onClick={onRecheck} className="text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:text-amber-300 ml-1" aria-label="إعادة الفحص">
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>
      {showSetup && (
        <div className="px-4 pb-4">
          <p className="text-xs text-amber-800 dark:text-amber-200/70 mb-2">
            أوامر تجهيز الخادم عبر SSH لمرة واحدة، بعد مراجعتها والتحقق من ملاءمتها للخادم:
          </p>
          <div className="relative rounded-lg bg-slate-950/80 border border-amber-500/20 p-3 pr-10">
            <pre dir="ltr" className="text-[11px] text-emerald-400 whitespace-pre-wrap break-all leading-relaxed">{installCmd}</pre>
            <div className="absolute top-2 right-2"><CopyButton text={installCmd} /></div>
          </div>
          <p className="text-xs text-amber-800 dark:text-amber-200/50 mt-2">بعد تثبيت المتطلبات، تحقق من إعدادات بيئة الخدمة ثم أعد الفحص.</p>
        </div>
      )}
    </div>
  );
}

// ─── RoleCard ─────────────────────────────────────────────────────────────────

function RoleCard({
  role, status, envReady, statusError, pending, onRetry, onBuild, onDownload,
}: {
  role: typeof ROLES[number];
  status: BuildStatus | null;
  envReady: boolean;
  statusError: boolean;
  pending: boolean;
  onRetry: () => void;
  onBuild: (r: RoleKey) => void;
  onDownload: (r: RoleKey) => void;
}) {
  const isBuilding = pending || status?.status === 'building';
  const isDone     = status?.status === 'done';
  const isFailed   = status?.status === 'failed' || status?.status === 'stale';
  const hasApk     = !!status?.apkAvailable;

  return (
    <div className={`relative overflow-hidden rounded-xl border ${role.border} bg-card`}>
      <div className={`h-1 w-full ao-gradient-primary`} />
      <div className="p-5">
        {/* Header */}
        <div className="flex items-center gap-3 mb-3">
          <div className={`w-9 h-9 rounded-lg flex items-center justify-center border ${role.border} ${role.iconBg}`}>
            {role.icon}
          </div>
          <div>
            <h3 className="text-sm font-bold text-foreground">{role.label}</h3>
            <span className="text-[11px] font-mono text-muted-foreground">...{role.pathSuffix}</span>
          </div>
        </div>

        <p className="text-xs text-muted-foreground leading-relaxed mb-4">{role.description}</p>

        {/* Status badge */}
        {status && status.status !== 'idle' && (
          <div className={`mb-3 rounded-lg px-3 py-2 text-xs border ${
            isBuilding ? 'bg-blue-500/10 border-blue-500/30 text-blue-800 dark:text-blue-300'
              : isDone  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
              : isFailed? 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
              : 'bg-slate-800 border-border text-muted-foreground'
          }`}>
            {isBuilding && (
              <div className="flex items-center gap-2">
                <div className="w-3 h-3 border border-blue-400/40 border-t-blue-400 rounded-full animate-spin" />
                <span>جارٍ البناء… <span className="opacity-60 text-[11px]">{formatTime(status.startedAt)}</span></span>
              </div>
            )}
            {isDone && (
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>اكتمل البناء · {formatTime(status.finishedAt)}</span>
                </div>
                {status.apkSize && <span className="font-mono opacity-70">{formatBytes(status.apkSize)}</span>}
              </div>
            )}
            {isFailed && (
              <div>
                <div className="flex items-center gap-1.5">
                  <XCircle className="w-3.5 h-3.5" />
                  <span>{status.status === 'stale' ? 'لم تُحدّث حالة البناء منذ أكثر من 15 دقيقة' : 'فشل البناء'} · {formatTime(status.finishedAt ?? status.startedAt)}</span>
                </div>
                {status.error && <pre className="mt-1 ml-5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-black/5 p-2 font-mono text-[11px] leading-snug dark:bg-white/5">{status.error}</pre>}
              </div>
            )}
          </div>
        )}

        {statusError && <div role="alert" className="mb-3 text-xs text-destructive">تعذر التحقق من الحالة الحالية. <button type="button" onClick={onRetry} className="underline font-semibold">إعادة الفحص</button></div>}
        {!status && !statusError && <p className="mb-3 text-xs text-muted-foreground">جارٍ التحقق من حالة البناء…</p>}
        {/* Action buttons */}
        <div className="flex gap-2">
          {hasApk && !statusError && !isBuilding && (
            <button
              onClick={() => onDownload(role.key)}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white transition"
            >
              <Download className="w-3.5 h-3.5" />
              تنزيل APK
            </button>
          )}
          <button
            onClick={() => onBuild(role.key)}
            disabled={!apkBuildActionAllowed(envReady, status?.status, statusError, pending)}
            className={`${hasApk ? '' : 'flex-1'} flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold transition text-white ao-gradient-primary disabled:opacity-40 disabled:cursor-not-allowed`}
          >
            {isBuilding ? (
              <><div className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" /> جارٍ البناء…</>
            ) : (
              <><Package className="w-3.5 h-3.5" />{hasApk ? 'إعادة البناء' : 'بناء APK'}</>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── page ─────────────────────────────────────────────────────────────────────

// ─── published releases ──────────────────────────────────────────────────────

interface ApkRelease {
  target: 'customer' | 'admin' | 'collector' | 'agent' | 'technician';
  label: string;
  available: boolean;
  size?: number;
  updatedAt?: string;
  version?: string;
  uploadedBy?: string;
  note?: string;
  url?: string;
  versionCode?: number;
  versionName?: string;
  minVersionCode?: number;
}

/**
 * The APKs offered on the customer and admin login pages. Super Admin
 * uploads a release build here; the login pages pick it up at once, with
 * a new version id in the link so Cloudflare serves the new file.
 */
function ReleasePanel() {
  const query = useApiQuery<{ success: boolean; releases: ApkRelease[]; maxBytes: number }>('/api/admin/apk/release');
  const [progress, setProgress] = useState<Record<string, number | null>>({});
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [mandatory, setMandatory] = useState<Record<string, boolean>>({});
  const sourceQuery = useApiQuery<{ success: boolean; source: 'upload' | 'github' }>('/api/admin/apk/source');
  const [savingSource, setSavingSource] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const source = !sourceQuery.isError && sourceQuery.data?.success === true && (sourceQuery.data.source === 'upload' || sourceQuery.data.source === 'github') ? sourceQuery.data.source : null;
  const changeSource = async (next: 'upload' | 'github') => {
    setSavingSource(true);
    setSourceError(null);
    try {
      const result = await apiAdmin<{success:boolean;source:string}>('/api/admin/apk/source', { method: 'PUT', body: JSON.stringify({ source: next }) });
      if(result?.success !== true || result.source !== next) throw new Error('لم يؤكد الخادم حفظ المصدر.');
      const refreshed = await sourceQuery.refetch();
      if(refreshed.isError || refreshed.data?.source !== next) throw new Error('تعذر التحقق من المصدر بعد الحفظ.');
    } catch (e) {
      setSourceError(e instanceof Error ? e.message : 'تعذر حفظ مصدر التحديث.');
    } finally {
      setSavingSource(false);
    }
  };
  const releases = query.data?.releases ?? [];
  const maxBytes = query.data?.maxBytes ?? 50 * 1024 * 1024;

  const upload = (target: string, file: File) => {
    if (!file.name.toLowerCase().endsWith('.apk')) {
      setErrors((e) => ({ ...e, [target]: 'اختر ملفًا بامتداد .apk.' }));
      return;
    }
    if (file.size > maxBytes) {
      setErrors((e) => ({ ...e, [target]: `الحجم ${formatBytes(file.size)} يتجاوز الحد ${formatBytes(maxBytes)}.` }));
      return;
    }
    setErrors((e) => ({ ...e, [target]: null }));
    setProgress((p) => ({ ...p, [target]: 0 }));
    const form = new FormData();
    form.append('target', target);
    form.append('file', file);
    if (notes[target]?.trim()) form.append('note', notes[target].trim());
    if (mandatory[target]) form.append('mandatory', '1');
    // XHR rather than fetch: a ~30 MB upload needs a progress bar.
    const xhr = new XMLHttpRequest();
    xhr.open('POST', buildUrl('/api/admin/apk/release'));
    xhr.withCredentials = true;
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) setProgress((p) => ({ ...p, [target]: Math.round((ev.loaded / ev.total) * 100) }));
    };
    xhr.onload = () => {
      setProgress((p) => ({ ...p, [target]: null }));
      let body: { success?: boolean; error?: string } = {};
      try { body = JSON.parse(xhr.responseText); } catch { /* non-JSON error page */ }
      if (xhr.status >= 200 && xhr.status < 300 && body.success) {
        setNotes((n) => ({ ...n, [target]: '' }));
        setMandatory((m) => ({ ...m, [target]: false }));
        query.refetch();
      } else {
        setErrors((e) => ({
          ...e,
          [target]: body.error || (xhr.status === 413 ? 'الملف أكبر من الحد المسموح به في الخادم.' : `تعذر الرفع (HTTP ${xhr.status}).`),
        }));
      }
    };
    xhr.onerror = () => {
      setProgress((p) => ({ ...p, [target]: null }));
      setErrors((e) => ({ ...e, [target]: 'انقطع الاتصال أثناء الرفع.' }));
    };
    xhr.send(form);
  };

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center gap-2 text-muted-foreground text-xs font-semibold mb-1">
        <Upload className="w-3.5 h-3.5 text-primary" /> نشر إصدارات التطبيقات
      </div>
      <p className="text-[11px] text-muted-foreground mb-3">
        انشر هنا إصدار التطبيق الأصلي الموقّع، وليس غلاف WebView. التطبيقات الأصلية الخمسة تتصل بعنوان خادم حضرموت راديوس من إعدادات الخادم داخل التطبيق. الحد الأقصى {formatBytes(maxBytes)}.
        يجب أن يكون رقم البناء أعلى وأن يكون توقيع الإصدار متوافقًا مع التطبيق المثبت.
      </p>
      <div className="rounded-lg border border-border bg-muted p-3 mb-3">
        <p className="text-xs font-semibold text-foreground mb-1">مصدر تحديث التطبيقات</p>
        <p className="text-[11px] text-muted-foreground mb-2">
          يعرض خيار GitHub الإصدار المتاح من <span dir="ltr" className="font-mono">apk-latest</span> بحسب بنية الهاتف للتطبيقات المدعومة.
          استخدم الرفع الخاص إذا اختلف توقيع تطبيقك أو شعاره أو عنوان خادمه. قد يرفض Android التحديث عند اختلاف التوقيع.
          عند تعذر الوصول إلى GitHub يُستخدم الإصدار المرفوع إن كان متاحًا.
        </p>
        <div className="flex rounded-lg border border-border p-0.5 w-fit" role="group" aria-label="مصدر التحديث">
          {([['upload', 'رفع نسخة خاصة'], ['github', 'GitHub']] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={source === key}
              disabled={savingSource || sourceQuery.isLoading || source === null}
              onClick={() => source !== key && changeSource(key)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium disabled:opacity-60 ${source === key ? 'bg-primary text-white' : 'text-muted-foreground hover:text-foreground'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {source === null && !sourceQuery.isLoading && <p role="alert" className="text-xs text-destructive">لم يتم التحقق من مصدر التحديث. <button type="button" className="underline" onClick={()=>void sourceQuery.refetch()}>إعادة الفحص</button></p>}
        {sourceError && <p className="text-xs text-red-700 dark:text-red-400 mt-2">{sourceError}</p>}
      </div>
      {query.isLoading && (
        <div className="flex items-center gap-2 text-muted-foreground text-xs"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> جارٍ التحميل…</div>
      )}
      {query.error && <p className="text-xs text-red-700 dark:text-red-400">تعذر تحميل بيانات الإصدارات. يتطلب هذا القسم صلاحيات المدير العام.</p>}
      <div className="space-y-2">
        {releases.map((r) => {
          const busy = progress[r.target] != null;
          return (
            <div key={r.target} className="rounded-lg border border-border bg-muted p-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-foreground">{APK_ROLE_LABELS[r.target]}</p>
                  {r.available ? (
                    <p className="text-[11px] text-muted-foreground mt-0.5 break-words">
                      {r.versionCode !== undefined && (
                        <span className="text-foreground">
                          الإصدار {r.versionName ?? '-'} (البناء {r.versionCode}) ·{' '}
                        </span>
                      )}
                      {formatBytes(r.size ?? 0)} · تاريخ الرفع {formatTime(r.updatedAt)}{r.uploadedBy ? ` بواسطة ${r.uploadedBy}` : ''} ·{' '}
                      <a href={r.url} className="text-primary hover:underline">تنزيل للفحص</a>
                    </p>
                  ) : (
                    <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">لا يوجد إصدار خاص مرفوع لهذا الدور؛ توفر نسخة GitHub يعتمد على المصدر المحدد والإصدار المنشور.</p>
                  )}
                  {r.available && r.note && <p className="text-[11px] text-muted-foreground mt-0.5 break-words">الملاحظات: {r.note}</p>}
                  {r.available && r.minVersionCode !== undefined && (
                    <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5">التحديث إلزامي للإصدارات الأقدم من البناء {r.minVersionCode}.</p>
                  )}
                </div>
                <label className="shrink-0">
                  <span className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] py-2 px-4 rounded-lg text-xs font-bold text-white transition ${busy ? 'bg-slate-700 cursor-not-allowed' : 'bg-primary hover:brightness-110 cursor-pointer'}`}>
                    {busy ? <><RefreshCw className="w-3 h-3 animate-spin" /> {progress[r.target]}%</> : <><Upload className="w-3 h-3" /> {r.available ? 'استبدال APK' : 'رفع APK'}</>}
                  </span>
                  <input
                    type="file"
                    accept=".apk,application/vnd.android.package-archive"
                    className="sr-only"
                    disabled={busy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) upload(r.target, f);
                    }}
                  />
                </label>
              </div>
              <div className="mt-3 flex flex-col sm:flex-row sm:items-center gap-2">
                <input
                  type="text"
                  value={notes[r.target] ?? ''}
                  onChange={(e) => setNotes((n) => ({ ...n, [r.target]: e.target.value }))}
                  maxLength={200}
                  disabled={busy}
                  placeholder="ملاحظات الإصدار للمستخدم (اختياري)"
                  aria-label={`ملاحظات الإصدار ${r.label}`}
                  className="flex-1 min-w-0 min-h-[40px] rounded-lg border border-border bg-input px-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                />
                <label className="inline-flex items-center gap-2 min-h-[40px] text-xs text-muted-foreground cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={mandatory[r.target] ?? false}
                    onChange={(e) => setMandatory((m) => ({ ...m, [r.target]: e.target.checked }))}
                    disabled={busy}
                    className="w-4 h-4 accent-primary"
                  />
                  تحديث إلزامي
                </label>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                اكتب الملاحظات قبل اختيار الملف. لا تفعّل التحديث الإلزامي إلا بعد اختبار الإصدار؛ فقد يمنع النسخ القديمة من الاستخدام.
              </p>
              {busy && (
                <div className="mt-2 h-1.5 rounded-full bg-slate-700 overflow-hidden">
                  <div className="h-full bg-primary transition" style={{ width: `${progress[r.target]}%` }} />
                </div>
              )}
              {errors[r.target] && <p className="text-[11px] text-red-700 dark:text-red-400 mt-2">{errors[r.target]}</p>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

type FirebaseKind = 'google-services' | 'service-account';

interface FirebaseStatus {
  clientConfig: { projectId: string; apps: Array<'customer' | 'admin' | 'collector' | 'agent' | 'technician'> } | null;
  serviceAccount: { projectId: string; clientEmail: string; source: 'env' | 'file' } | null;
  projectMismatch: boolean;
  ready: { customer: boolean; admin: boolean; collector: boolean; agent: boolean; technician: boolean };
}

const FIREBASE_FILES: Array<{ kind: FirebaseKind; label: string; hint: string }> = [
  {
    kind: 'google-services',
    label: 'google-services.json',
    hint: 'Firebase console → Project settings → Your apps → تطبيق Android → تنزيل google-services.json',
  },
  {
    kind: 'service-account',
    label: 'مفتاح حساب الخدمة',
    hint: 'Firebase console → Project settings → Service accounts → Generate new private key',
  },
];

function FirebasePanel() {
  const query = useApiQuery<{ success: boolean } & FirebaseStatus>('/api/admin/push-config');
  const [busy, setBusy] = useState<FirebaseKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const status = query.data;

  const upload = async (kind: FirebaseKind, file: File) => {
    setBusy(kind);
    setError(null);
    try {
      const form = new FormData();
      form.append('kind', kind);
      form.append('file', file);
      await apiAdmin('/api/admin/push-config', { method: 'POST', body: form });
      await query.refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر رفع الملف.');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (kind: FirebaseKind) => {
    setBusy(kind);
    setError(null);
    try {
      await apiAdmin(`/api/admin/push-config?kind=${kind}`, { method: 'DELETE' });
      await query.refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذر حذف الملف.');
    } finally {
      setBusy(null);
    }
  };

  const describe = (kind: FirebaseKind) => {
    if (!status) return null;
    if (kind === 'google-services') {
      return status.clientConfig
        ? `Project ${status.clientConfig.projectId} · التطبيقات: ${status.clientConfig.apps.map((a) => (a === 'admin' ? 'الإدارة' : a === 'collector' ? 'المحصّل' : a === 'agent' ? 'الوكيل' : a === 'technician' ? 'الفني' : 'المشترك')).join(', ')}`
        : null;
    }
    return status.serviceAccount
      ? `Project ${status.serviceAccount.projectId} · ${status.serviceAccount.clientEmail}${status.serviceAccount.source === 'env' ? ' (من .env)' : ''}`
      : null;
  };

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center gap-2 text-muted-foreground text-xs font-semibold mb-1">
        <Bell className="w-3.5 h-3.5 text-primary" /> الإشعارات الفورية (اختياري)
      </div>
      <p className="text-[11px] text-muted-foreground mb-3">
        تحصل التطبيقات الأصلية على إعدادات الإشعارات من الخادم. دون Firebase تستخدم التطبيقات المدعومة الفحص الدوري وعند فتح التطبيق.
        للإشعارات الفورية، ارفع ملفي إعدادات من مشروع Firebase نفسه. حافظ على سرية مفتاح حساب الخدمة.
      </p>
      {query.isLoading && (
        <div className="flex items-center gap-2 text-muted-foreground text-xs"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> جارٍ التحميل…</div>
      )}
      {query.error && <p className="text-xs text-red-700 dark:text-red-400">تعذر تحميل إعدادات Firebase. يتطلب القسم صلاحيات المدير العام.</p>}
      {status && (
        <>
          <div className="flex flex-wrap gap-2 mb-3">
            {(['customer', 'admin', 'collector', 'agent', 'technician'] as const).map((app) => (
              <span
                key={app}
                className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] border ${status.ready[app] ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300' : 'border-border bg-muted text-muted-foreground'}`}
              >
                {status.ready[app] ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                تطبيق {APK_ROLE_LABELS[app]}: {status.ready[app] ? 'Firebase (فوري)' : 'فحص دوري'}
              </span>
            ))}
          </div>
          {status.projectMismatch && (
            <p className="text-[11px] text-amber-800 dark:text-amber-300 mb-3">
              الملفان من مشروعين مختلفين ({status.clientConfig?.projectId} و{' '}
              {status.serviceAccount?.projectId}). يستمر الفحص الدوري حتى تتطابق إعدادات المشروع.
            </p>
          )}
          <div className="space-y-2">
            {FIREBASE_FILES.map(({ kind, label, hint }) => {
              const info = describe(kind);
              const fromEnv = kind === 'service-account' && status.serviceAccount?.source === 'env';
              return (
                <div key={kind} className="rounded-lg border border-border bg-muted p-3 flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-foreground">{label}</p>
                    <p className={`text-[11px] mt-0.5 break-words ${info ? 'text-muted-foreground' : 'text-muted-foreground'}`}>{info ?? 'لم يُرفع بعد.'}</p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">{hint}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {info && !fromEnv && (
                      <button
                        type="button"
                        onClick={() => remove(kind)}
                        disabled={busy !== null}
                        aria-label={`حذف ${label}`}
                        className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] rounded-lg border border-border text-muted-foreground hover:text-red-700 dark:text-red-300 hover:border-red-500/40 disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {!fromEnv && (
                      <label>
                        <span className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] py-2 px-4 rounded-lg text-xs font-bold text-white ${busy ? 'bg-slate-700 cursor-not-allowed' : 'bg-primary hover:brightness-110 cursor-pointer'}`}>
                          {busy === kind ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3" />}
                          {info ? 'استبدال' : 'رفع'}
                        </span>
                        <input
                          type="file"
                          accept=".json,application/json"
                          className="sr-only"
                          disabled={busy !== null}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) void upload(kind, f);
                          }}
                        />
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {status.serviceAccount?.source === 'env' && (
            <p className="text-[11px] text-muted-foreground mt-2">
              يقرأ الخادم مفتاح حساب الخدمة من المتغير FIREBASE_SERVICE_ACCOUNT_JSON في ملف البيئة. احذف المتغير
              إذا أردت ضبطه هنا.
            </p>
          )}
          {error && <p className="text-[11px] text-red-700 dark:text-red-400 mt-2">{error}</p>}
        </>
      )}
    </div>
  );
}

export default function DownloadApkPage() {
  const [statuses, setStatuses] = useState<Partial<Record<RoleKey, BuildStatus>>>({});
  const [building, setBuilding] = useState<Set<RoleKey>>(new Set());
  const [statusErrors, setStatusErrors] = useState<Partial<Record<RoleKey, boolean>>>({});
  const checking = useRef(new Set<RoleKey>());
  const triggering = useRef(new Set<RoleKey>());
  const [customUrl, setCustomUrl] = useState('');
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [logoError, setLogoError] = useState('');

  // ─── React Query: Env status + default URL ──────────────────────────────────
  const envQuery = useApiQuery<EnvStatus & { defaultUrl?: string }>('/api/admin/apk/trigger');
  const env = envQuery.isError ? null : envQuery.data ?? null;
  useEffect(() => {
    if (envQuery.data?.defaultUrl && !customUrl) setCustomUrl(envQuery.data.defaultUrl);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [envQuery.data]);

  // ─── React Query: Company logo ──────────────────────────────────────────────
  const companyQuery = useApiQuery<{ logo?: string | null }>('/api/company');
  const currentLogo = companyQuery.data?.logo ?? null;

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    setLogoError('');
    try {
      const form = new FormData();
      form.append('file', file);
      const data = await apiAdmin<{ success: boolean; url?: string; error?: string }>('/api/upload/logo', { method: 'POST', body: form });
      if (data.success && data.url) {
        const company = await apiAdmin<Record<string, unknown>>('/api/company');
        await apiAdmin('/api/company', {
          method: 'POST',
          body: JSON.stringify({ ...company, logo: data.url }),
        });
        companyQuery.refetch();
      } else {
        setLogoError(data.error || 'تعذر الرفع');
      }
    } catch (e: unknown) {
      setLogoError((e instanceof Error ? e.message : String(e)) || 'تعذر الاتصال بالخادم');
    } finally {
      setUploadingLogo(false);
      e.target.value = '';
    }
  };

  const fetchStatus = useCallback(async (role: RoleKey) => {
    if (checking.current.has(role) || triggering.current.has(role)) return null;
    checking.current.add(role);
    try {
      const data = await apiAdmin<BuildStatus>(`/api/admin/apk/status?role=${role}`, { cache: 'no-store' });
      if (!isApkBuildStatus(data)) throw new Error('استجابة حالة البناء غير صالحة');
      if (triggering.current.has(role)) return null;
      setStatuses(prev => ({ ...prev, [role]: data }));
      setStatusErrors(prev => ({ ...prev, [role]: false }));
      setBuilding(prev => {
        if (prev.has(role) === (data.status === 'building')) return prev;
        const next = new Set(prev);
        if (data.status === 'building') next.add(role); else next.delete(role);
        return next;
      });
      return data;
    } catch {
      setStatusErrors(prev => ({ ...prev, [role]: true }));
      return null;
    } finally {
      checking.current.delete(role);
    }
  }, []);

  useEffect(() => {
    APK_ROLES.forEach(role => void fetchStatus(role));
  }, [fetchStatus]);

  // Poll roles that are building
  useEffect(() => {
    if (building.size === 0) return;
    const id = setInterval(async () => {
      for (const role of building) {
        await fetchStatus(role);
      }
    }, 3000);
    return () => clearInterval(id);
  }, [building, fetchStatus]);

  async function handleBuild(role: RoleKey) {
    if (checking.current.has(role) || triggering.current.has(role) ||
        !apkBuildActionAllowed(!!env?.ready, statuses[role]?.status, !!statusErrors[role], building.has(role))) return;
    triggering.current.add(role);
    setBuilding(prev => new Set([...prev, role]));
    setStatuses(prev => ({ ...prev, [role]: { ...prev[role], status: 'building', startedAt: new Date().toISOString() } }));
    try {
      const urlParam = customUrl.trim() ? `&url=${encodeURIComponent(customUrl.trim())}` : '';
      const result = await apiAdmin<{ status: string }>(`/api/admin/apk/trigger?role=${role}${urlParam}`, { method: 'POST' });
      if (result.status !== 'building') throw new Error('لم يؤكد الخادم بدء البناء');
    } catch (e: unknown) {
      setStatusErrors(prev => ({ ...prev, [role]: true }));
      showError((e instanceof Error ? e.message : String(e)) || 'تعذر تأكيد بدء البناء. تحقق من الحالة قبل المحاولة مجددًا.');
    } finally {
      triggering.current.delete(role);
      await fetchStatus(role);
    }
  }

  return (
    <div dir="rtl" className="space-y-5 p-4 sm:p-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="relative overflow-hidden rounded-2xl ao-card p-5">
        <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-primary to-transparent" />
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-cyan-500/20 flex items-center justify-center border border-cyan-500/30">
            <span aria-hidden className="ao-gradient-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"><Smartphone className="h-5 w-5" /></span>
          </div>
          <div>
            <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground tracking-tight">مركز تطبيقات Android</h1>
            <p className="text-xs text-muted-foreground mt-0.5">بناء التطبيقات على الخادم وإدارة الإصدارات والتحديثات والإشعارات.</p>
          </div>
        </div>
      </div>

      <div className="ao-card p-4 text-sm text-muted-foreground space-y-2">
        <h2 className="font-bold text-foreground">دليل الاستخدام</h2>
        <p>التطبيقات الأصلية الخمسة هي الخيار المستهدف للتشغيل. اختر إعدادات الخادم داخل التطبيق، وأدخل عنوان النظام الأساسي دون مسار /admin أو /api. استخدم HTTPS موثوقًا للوصول الخارجي. يمكن بناء WebView للتجربة، لكنه ليس بديلًا متوافقًا للتحديث فوق التطبيق الأصلي.</p>
        <div className="flex flex-wrap gap-2 text-xs"><a href="#apk-build" className="rounded-lg border border-border px-3 py-2 text-primary">بناء التطبيقات</a><a href="#apk-release" className="rounded-lg border border-border px-3 py-2 text-primary">نشر الإصدارات</a><a href="#apk-push" className="rounded-lg border border-border px-3 py-2 text-primary">الإشعارات</a></div>
      </div>
      <h2 id="apk-build" className="text-lg font-bold text-foreground scroll-mt-24">1. بناء تطبيقات WebView</h2>

      {/* URL Config */}
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex items-center gap-2 text-muted-foreground text-xs font-semibold mb-3">
          <Globe className="w-3.5 h-3.5 text-primary" /> عنوان الخادم داخل تطبيق WebView
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="url"
            dir="ltr"
            aria-label="عنوان الخادم"
            value={customUrl}
            onChange={e => setCustomUrl(e.target.value)}
            placeholder="https://radius.example.com"
            className="flex-1 bg-input border border-border text-foreground text-xs rounded-lg px-3 py-2 placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
          />
        </div>
        <p className="text-[11px] text-muted-foreground mt-2">
          عنوان ثابت يتصل به تطبيق WebView. استخدم عنوانًا محليًا يمكن الوصول إليه داخل الشبكة أو عنوان HTTPS موثوقًا للوصول الخارجي.
          مثال: <code dir="ltr" className="text-muted-foreground">https://radius.example.com</code>
        </p>
      </div>

      {/* Logo APK */}
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex items-center gap-2 text-muted-foreground text-xs font-semibold mb-3">
          <ImageIcon className="w-3.5 h-3.5 text-primary" /> شعار التطبيقات
        </div>
        {/* Preview - full width */}
        <div className="w-44 h-44 mx-auto rounded-xl border border-border bg-muted flex items-center justify-center overflow-hidden mb-3">
          {currentLogo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={currentLogo} alt="Logo" className="max-h-full max-w-full object-contain p-3" loading="lazy" />
          ) : (
            <div className="flex flex-col items-center gap-2">
              <ImageIcon className="w-10 h-10 text-muted-foreground" />
              <span className="text-xs text-muted-foreground">لا يوجد شعار</span>
            </div>
          )}
        </div>
        {/* Upload */}
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 cursor-pointer">
            <span className={`inline-flex items-center gap-1.5 py-2 px-4 rounded-lg text-xs font-bold transition text-white ${
              uploadingLogo ? 'bg-slate-700 cursor-not-allowed' : 'bg-primary hover:brightness-110'
            }`}>
              {uploadingLogo ? (
                <><RefreshCw className="w-3 h-3 animate-spin" /> جارٍ الرفع…</>
              ) : (
                <><Upload className="w-3 h-3" /> {currentLogo ? 'استبدال الشعار' : 'رفع الشعار'}</>
              )}
            </span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/jpg,image/webp,image/svg+xml,image/avif,image/gif"
              onChange={handleLogoUpload}
              disabled={uploadingLogo}
              className="hidden"
            />
          </label>
          <div>
            <p className="text-[11px] text-muted-foreground">
              PNG/JPG/SVG/WebP/AVIF/GIF, الحد 2 MB. يُستخدم الشعار أيقونةً عند بناء التطبيق.
            </p>
            {logoError && <p className="text-[11px] text-red-700 dark:text-red-400 mt-1">{logoError}</p>}
            {currentLogo && !logoError && (
              <p className="text-[11px] text-emerald-400 mt-1">الشعار الحالي محفوظ في الخادم.</p>
            )}
          </div>
        </div>
      </div>

      {/* Env Banner */}
      {env && <EnvBanner env={env} onRecheck={() => envQuery.refetch()} />}
      {envQuery.isError ? (
        <div role="alert" className="ao-card p-3 text-sm text-destructive">تعذر فحص بيئة البناء؛ لا يعني ذلك أن Java أو Android SDK غير مثبتين. <button type="button" onClick={() => envQuery.refetch()} className="ms-2 font-semibold underline">إعادة الفحص</button></div>
      ) : !env && <div className="flex items-center gap-2 text-muted-foreground text-sm"><RefreshCw className="w-4 h-4 animate-spin" /> جارٍ فحص بيئة البناء…</div>}

      {/* Role Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {ROLES.map(role => (
          <RoleCard
            key={role.key}
            role={role}
            status={statuses[role.key] ?? null}
            envReady={!!env?.ready}
            statusError={!!statusErrors[role.key]}
            pending={building.has(role.key)}
            onRetry={() => void fetchStatus(role.key)}
            onBuild={handleBuild}
            onDownload={(r) => { window.location.href = `/api/admin/apk/file?role=${r}`; }}
          />
        ))}
      </div>

      <h2 id="apk-release" className="text-lg font-bold text-foreground scroll-mt-24">2. نشر الإصدارات والتحديثات</h2>
      <ReleasePanel />
      <details id="apk-push" className="ao-card p-4 scroll-mt-24">
        <summary className="cursor-pointer font-bold text-foreground">3. إعداد الإشعارات الفورية (اختياري)</summary>
        <div className="mt-3"><FirebasePanel /></div>
      </details>
      {/* Info */}
      <div className="rounded-xl border border-border bg-card p-4 space-y-2">
        <div className="flex items-center gap-2 text-muted-foreground text-xs font-semibold mb-1">
          <Terminal className="w-3.5 h-3.5" /> معلومات البناء
        </div>
        <div className="space-y-1.5 text-xs text-muted-foreground">
          <div className="flex items-start gap-2">
            <Clock className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-muted-foreground" />
            <span>قد يستغرق البناء الأول مدة أطول بسبب تنزيل الاعتماديات؛ تختلف المدة حسب إمكانات الخادم والاتصال.</span>
          </div>
          <div className="flex items-start gap-2">
            <HardDrive className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-muted-foreground" />
            <span>يُحفظ ملف APK في <code className="text-muted-foreground font-mono">/var/data/salfanet/apk/</code> ويظل متاحًا حتى إعادة البناء.</span>
          </div>
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-emerald-500" />
            <span>يُستخدم الشعار المرفوع عند بناء التطبيق أو تنزيل مشروع ZIP.</span>
          </div>
        </div>
      </div>

      {/* Fallback: ZIP download */}
      <details className="rounded-xl border border-border bg-card overflow-hidden group">
        <summary className="flex items-center justify-between px-4 py-3 cursor-pointer text-xs text-muted-foreground hover:text-muted-foreground select-none">
          <span>خيارات متقدمة: تنزيل مشروع ZIP للبناء اليدوي (GitHub Actions / Android Studio)</span>
          <ChevronDown className="w-3.5 h-3.5 group-open:rotate-180 transition-transform" />
        </summary>
        <div className="px-4 pb-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
          {ROLES.map(r => (
            <a
              key={r.key}
              href={`/api/admin/download-apk?role=${r.key}`}
              className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground border border-border hover:border-border bg-muted hover:bg-card transition"
            >
              <Download className="w-3 h-3" />{APK_ROLE_LABELS[r.key]}
            </a>
          ))}
        </div>
      </details>
    </div>
  );
}
