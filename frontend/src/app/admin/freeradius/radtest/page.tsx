'use client';

import { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { Play, Loader2, CheckCircle, XCircle, Key, User, Server, Shield, Terminal, Copy, Clock } from 'lucide-react';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { useApiMutation } from '@/lib/api/hooks';

interface RadTestResult {
    success: boolean;
    responseCode: string;
    responseType: string;
    duration: number;
    attributes: { name: string; value: string }[];
    rawOutput: string;
}

export default function RadTestPage() {
    const { t } = useTranslation();
  const { addToast } = useToast();
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [nasIP, setNasIP] = useState('127.0.0.1');
    const [nasPort, setNasPort] = useState('1812');
    const [secret, setSecret] = useState('');
    const [result, setResult] = useState<RadTestResult | null>(null);
    const [showRaw, setShowRaw] = useState(false);

    // ─── React Query: RadTest mutation ──────────────────────────────────────────
    const radtestMutation = useApiMutation<{ result: RadTestResult; error?: string }, { username: string; password: string; nasIP: string; nasPort: number; secret: string }>('/api/freeradius/radtest', {
        method: 'POST',
    });
    const testing = radtestMutation.isPending;

    const handleTest = async () => {
        if (!username.trim() || !password || !secret.trim() || !nasIP.trim() || !/^\d+$/.test(nasPort) || Number(nasPort) < 1 || Number(nasPort) > 65535) {
            addToast({ type: 'warning', title: t('radius.requiredFields'), description: 'أدخل بيانات المصادقة وعنوان الخادم والمنفذ والمفتاح المشترك' });
            return;
        }

        setResult(null);

        try {
            const data = await radtestMutation.mutateAsync({
                username,
                password,
                nasIP,
                nasPort: parseInt(nasPort, 10),
                secret
            });

            setResult(data.result);
        } catch (error: unknown) {
            addToast({ type: 'error', title: t('common.error'), description: (error instanceof Error ? error.message : String(error)) || 'تعذر تشغيل الاختبار' });
        }
    };

    const copyDiagnosticOutput = async () => {
        if (!result?.rawOutput) return;
        try {
            await navigator.clipboard.writeText(result.rawOutput);
            addToast({ type: 'success', title: 'تم النسخ', duration: 1500 });
        } catch {
            addToast({ type: 'error', title: 'تعذر نسخ نتائج التشخيص' });
        }
    };

    return (
        <div className="space-y-6">
            {/* Header */}
            <div>
                <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground flex items-center gap-3 tracking-tight">
                    <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><Shield className="h-5 w-5" /></span>
                    {t('radius.radTestTitle')}
                </h1>
                <p className="text-sm text-muted-foreground mt-1">
                    {t('radius.radTestSubtitle')}
                </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Test Form */}
                <div className="ao-card p-6">
                    <h2 className="text-lg font-semibold text-foreground mb-4 flex items-center gap-2">
                        <Key className="w-5 h-5 text-primary" />
                        {t('radius.authTest')}
                    </h2>

                    <div className="space-y-4">
                        {/* Username */}
                        <div>
                            <label className="block text-sm font-medium text-foreground mb-1.5">
                                <User className="w-4 h-4 inline mr-1" />
                                {t('radius.username')}
                            </label>
                            <input
                                type="text"
                                value={username}
                                onChange={(e) => setUsername(e.target.value)}
                                placeholder="اسم المستخدم أو الكرت ذي كلمة المرور"
                                className="w-full px-4 py-2.5 bg-card border border-border rounded-[10px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-4 focus:ring-primary/15 focus:border-primary hover:border-primary/40"
                            />
                        </div>

                        {/* Password */}
                        <div>
                            <label className="block text-sm font-medium text-foreground mb-1.5">
                                <Key className="w-4 h-4 inline mr-1" />
                                {t('radius.password')}
                            </label>
                            <input
                                type="password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                placeholder="كلمة المرور"
                                className="w-full px-4 py-2.5 bg-card border border-border rounded-[10px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-4 focus:ring-primary/15 focus:border-primary hover:border-primary/40"
                            />
                        </div>

                        {/* RADIUS destination (not NAS identity) */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div>
                                <label className="block text-sm font-medium text-foreground mb-1.5">
                                    <Server className="w-4 h-4 inline mr-1" />
                                    عنوان خادم RADIUS
                                </label>
                                <input
                                    type="text"
                                    value={nasIP}
                                    onChange={(e) => setNasIP(e.target.value)}
                                    placeholder="127.0.0.1"
                                    className="w-full px-4 py-2.5 bg-card border border-border rounded-[10px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-4 focus:ring-primary/15 focus:border-primary hover:border-primary/40"
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-foreground mb-1.5">
                                    منفذ المصادقة UDP
                                </label>
                                <input
                                    type="text"
                                    value={nasPort}
                                    onChange={(e) => setNasPort(e.target.value)}
                                    placeholder="1812"
                                    className="w-full px-4 py-2.5 bg-card border border-border rounded-[10px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-4 focus:ring-primary/15 focus:border-primary hover:border-primary/40"
                                />
                            </div>
                        </div>

                        {/* Secret */}
                        <div>
                            <label className="block text-sm font-medium text-foreground mb-1.5">
                                <Shield className="w-4 h-4 inline mr-1" />
                                {t('radius.sharedSecret')}
                            </label>
                            <input
                                type="password"
                                value={secret}
                                onChange={(e) => setSecret(e.target.value)}
                                placeholder="المفتاح المشترك للعميل الذي يجري الاختبار"
                                className="w-full px-4 py-2.5 bg-card border border-border rounded-[10px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-4 focus:ring-primary/15 focus:border-primary hover:border-primary/40"
                            />
                            <p className="text-xs text-muted-foreground mt-1">
                                أدخل مفتاح عميل RADIUS المصرح له من الخادم. هذا الاختبار لا يحاكي هوية الراوتر تلقائيًا.
                            </p>
                        </div>

                        {/* Test Button */}
                        <button
                            onClick={handleTest}
                            disabled={testing}
                            className="w-full flex items-center justify-center gap-2 px-4 py-3 ao-gradient-primary hover:brightness-110 text-white font-medium rounded-xl transition-colors disabled:opacity-50"
                        >
                            {testing ? (
                                <>
                                    <Loader2 className="w-5 h-5 animate-spin" />
                                    {t('radius.testing')}
                                </>
                            ) : (
                                <>
                                    <Play className="w-5 h-5" />
                                    {t('radius.runTest')}
                                </>
                            )}
                        </button>
                    </div>
                </div>

                {/* Results */}
                <div className="ao-card overflow-hidden">
                    <div className="p-4 border-b border-border flex items-center justify-between">
                        <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
                            <Terminal className="w-5 h-5 text-primary" />
                            {t('radius.testResult')}
                        </h2>
                        {result && (
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => setShowRaw(!showRaw)}
                                    className="text-xs text-primary hover:underline"
                                >
                                    {showRaw ? 'عرض النتيجة' : 'عرض التشخيص الآمن'}
                                </button>
                                <button
                                    onClick={copyDiagnosticOutput}
                                    className="p-1.5 hover:bg-muted rounded transition-colors"
                                    title={t('radius.copy')}
                                >
                                    <Copy className="w-4 h-4 text-muted-foreground" />
                                </button>
                            </div>
                        )}
                    </div>

                    <div className="p-4 min-h-[300px]">
                        {!result ? (
                            <div className="flex flex-col items-center justify-center h-full text-center py-12">
                                <Shield className="w-12 h-12 text-muted-foreground/50 mb-3" />
                                <p className="text-sm text-muted-foreground">
                                    شغّل اختبارًا لعرض النتيجة
                                </p>
                            </div>
                        ) : showRaw ? (
                            <pre dir="ltr" className="text-xs font-mono text-foreground bg-muted/50 p-4 rounded-lg overflow-x-auto whitespace-pre-wrap">
                                {result.rawOutput}
                            </pre>
                        ) : (
                            <div className="space-y-4">
                                {/* Status */}
                                <div className={`flex items-center gap-3 p-4 rounded-lg ${result.success ? 'bg-green-500/10' : 'bg-red-500/10'
                                    }`}>
                                    {result.success ? (
                                        <CheckCircle className="w-8 h-8 text-green-500" />
                                    ) : (
                                        <XCircle className="w-8 h-8 text-red-500" />
                                    )}
                                    <div>
                                        <p className={`font-bold ${result.success ? 'text-green-600' : 'text-red-600'}`}>
                                            {({ 'Access-Accept': 'تم قبول المصادقة', 'Access-Reject': 'رفض المصادقة', 'Access-Challenge': 'المصادقة غير مكتملة', Timeout: 'انتهت مهلة الرد', Unknown: 'لم يتأكد رد الخادم' } as Record<string, string>)[result.responseType] || 'رد غير معروف'}
                                        </p>
                                        <p className="text-sm text-muted-foreground">
                                            رمز النتيجة: {result.responseCode}
                                        </p>
                                    </div>
                                </div>

                                {/* Duration */}
                                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                    <Clock className="w-4 h-4" />
                                    زمن الاستجابة: {result.duration} مللي ثانية
                                </div>

                                {/* Attributes */}
                                {result.attributes && result.attributes.length > 0 && (
                                    <div>
                                        <h3 className="text-sm font-medium text-foreground mb-2">
                                            {t('radius.replyAttributes')}
                                        </h3>
                                        <div className="space-y-1">
                                            {result.attributes.map((attr, idx) => (
                                                <div key={idx} className="flex justify-between text-xs py-1.5 px-3 bg-muted/50 rounded">
                                                    <span className="text-primary font-mono">{attr.name}</span>
                                                    <span className="text-foreground font-mono">{attr.value}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Command Help */}
            <div className="ao-card p-6">
                <h3 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-primary" />
                    {t('radius.manualCommand')}
                </h3>
                <code dir="ltr" className="block text-xs font-mono bg-muted/50 p-3 rounded-lg text-muted-foreground overflow-x-auto">
                    radtest {'[-6] <username> <password> <server>:<port> 0 <secret>'}
                </code>
            </div>
        </div>
    );
}
