'use client';

import { yemenMobile } from '@/lib/yemen-phone';
import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { formatWIB } from '@/lib/timezone';
import { 
  Gift, Copy, Share2, Users, Wallet, Clock, CheckCircle, 
  Loader2, AlertCircle, ExternalLink, QrCode
} from 'lucide-react';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { CyberCard, CyberButton } from '@/components/cyberpunk';
import { apiCustomer, ApiError } from '@/lib/api';

export const dynamic = 'force-dynamic';

interface ReferralData {
  code: string | null;
  shareUrl: string | null;
  referredBy: { id: string; name: string } | null;
  stats: {
    totalReferred: number;
    totalRewardsCredited: number;
    totalRewardsCount: number;
    pendingRewardsAmount: number;
    pendingRewardsCount: number;
  };
  recentReferrals: Array<{
    id: string;
    name: string;
    createdAt: string;
  }>;
}

interface ReferralConfig {
  enabled: boolean;
  rewardAmount: number;
  rewardType: string;
  adminPhone: string | null;
}

interface RewardItem {
  id: string;
  amount: number;
  status: string;
  type: string;
  creditedAt: string | null;
  createdAt: string;
  referred: {
    id: string;
    name: string;
    createdAt: string;
  };
}

export default function CustomerReferralPage() {
  const router = useRouter();
  const { addToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [referral, setReferral] = useState<ReferralData | null>(null);
  const [config, setConfig] = useState<ReferralConfig | null>(null);
  const [rewards, setRewards] = useState<RewardItem[]>([]);
  const [activeTab, setActiveTab] = useState<'overview' | 'rewards'>('overview');

  const getToken = () => localStorage.getItem('customer_token');

  const loadReferralData = useCallback(async () => {
    try {
      const token = getToken();
      if (!token) { router.push('/customer/login'); return; }

      const data = await apiCustomer<{ success: boolean; referral: ReferralData; config: ReferralConfig }>('/api/customer/referral');

      if (data.success) {
        setReferral(data.referral);
        setConfig(data.config);
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { router.push('/customer/login'); return; }
      console.error('Load referral error:', error);
    } finally {
      setLoading(false);
    }
  }, [router]);

  const loadRewards = useCallback(async () => {
    try {
      const token = getToken();
      if (!token) return;

      const data = await apiCustomer<{ success: boolean; rewards: RewardItem[] }>('/api/customer/referral/rewards');

      if (data.success) {
        setRewards(data.rewards);
      }
    } catch (error) {
      console.error('Load rewards error:', error);
    }
  }, []);

  useEffect(() => {
    loadReferralData();
    loadRewards();
  }, [loadReferralData, loadRewards]);

  const generateCode = async () => {
    setGenerating(true);
    try {
      const token = getToken();
      if (!token) return;

      const data = await apiCustomer<{ success: boolean; error?: string }>('/api/customer/referral', {
        method: 'POST',
      });

      if (data.success) {
        addToast({ type: 'success', title: 'نجاح!', description: 'تم إنشاء رمز الإحالة بنجاح' });
        loadReferralData();
      } else {
        addToast({ type: 'error', title: 'خطأ', description: data.error || 'تعذر إنشاء رمز الإحالة' });
      }
    } catch (error) {
      if (error instanceof ApiError) addToast({ type: 'error', title: 'خطأ', description: error.message || 'تعذر إنشاء رمز الإحالة' });
      else addToast({ type: 'error', title: 'خطأ', description: 'تعذر إنشاء رمز الإحالة' });
    } finally {
      setGenerating(false);
    }
  };

  const copyCode = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      addToast({ type: 'success', title: 'تم النسخ!', description: 'تم النسخ إلى الحافظة' });
    } catch {
      // Fallback
      const textarea = document.createElement('textarea');
      textarea.value = text;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      addToast({ type: 'success', title: 'تم النسخ!', description: 'تم النسخ إلى الحافظة' });
    }
  };

  const shareReferral = async () => {
    if (!referral?.shareUrl) return;

    const shareData = {
      title: 'دعوة الأصدقاء',
      text: `اشترك في الإنترنت باستخدام رمز الإحالة الخاص بي: ${referral.code}\nاحصل على مكافأة في الرصيد!`,
      url: referral.shareUrl,
    };

    if (navigator.share) {
      try {
        await navigator.share(shareData);
      } catch (err: unknown) {
        if (err instanceof Error && err.name !== 'AbortError') {
          copyCode(referral.shareUrl);
        }
      }
    } else {
      copyCode(referral.shareUrl);
    }
  };

  const formatCurrency = (amount: number) =>
    `${Math.round(Number(amount) || 0).toLocaleString('en-US')} ر.ي`;

  const formatDate = (dateStr: string) => formatWIB(dateStr, 'd MMM yyyy');

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="w-8 h-8 animate-spin text-cyan-500" />
      </div>
    );
  }

  if (!config?.enabled) {
    return (
      <div className="p-4 space-y-4 w-full">
        <h1 className="text-xl font-bold text-foreground">دعوة الأصدقاء</h1>
        <CyberCard>
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <AlertCircle className="w-12 h-12 text-gray-400 mb-4" />
            <h3 className="text-lg font-semibold text-muted-foreground">
              برنامج الإحالات غير مفعّل
            </h3>
            <p className="text-sm text-muted-foreground mt-2 max-w-sm">
              لم تُفعّل الإدارة برنامج الإحالات حاليًا. يرجى التحقق لاحقًا.
            </p>
          </div>
        </CyberCard>
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4 w-full">
      <h1 className="text-xl font-bold text-foreground flex items-center gap-2">
        <Gift className="w-5 h-5 text-cyan-500" />
        برنامج الإحالات
      </h1>

      {/* Referral Code Card */}
      <CyberCard>
        <div className="space-y-4">
          <div className="text-center">
            <p className="text-sm text-muted-foreground mb-2">رمز الإحالة الخاص بك</p>
            {referral?.code ? (
              <>
                <div className="flex items-center justify-center gap-3">
                  <span className="text-3xl font-bold tracking-widest text-cyan-600 dark:text-cyan-400 font-mono">
                    {referral.code}
                  </span>
                  <button
                    onClick={() => copyCode(referral.code!)}
                    className="p-2 rounded-lg bg-cyan-100 dark:bg-cyan-900/30 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-200 dark:hover:bg-cyan-900/50 transition-colors"
                    title="نسخ الرمز"
                  >
                    <Copy className="w-5 h-5" />
                  </button>
                </div>

                {/* Share URL */}
                {referral.shareUrl && (
                  <div className="mt-3 space-y-2">
                    <div className="flex items-center gap-2 bg-muted rounded-lg p-2 text-xs">
                      <ExternalLink className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                      <span className="text-muted-foreground truncate flex-1">
                        {referral.shareUrl}
                      </span>
                      <button
                        onClick={() => copyCode(referral.shareUrl!)}
                        className="text-cyan-500 hover:text-cyan-600 flex-shrink-0"
                       aria-label="نسخ">
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {/* Share Button */}
                <div className="mt-4">
                  <CyberButton onClick={shareReferral} className="w-full">
                    <Share2 className="w-4 h-4 mr-2" />
                    مشاركة رمز الإحالة
                  </CyberButton>
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <p className="text-muted-foreground text-sm">
                  ليس لديك رمز إحالة بعد. أنشئ رمزًا الآن لدعوة أصدقائك!
                </p>
                <CyberButton onClick={generateCode} disabled={generating}>
                  {generating ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  ) : (
                    <QrCode className="w-4 h-4 mr-2" />
                  )}
                  {generating ? 'جارٍ الإنشاء...' : 'إنشاء رمز إحالة'}
                </CyberButton>
              </div>
            )}
          </div>
        </div>
      </CyberCard>

      {/* Reward Info + How it Works */}
      <CyberCard>
        <div className="p-1 space-y-4">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-emerald-100 dark:bg-emerald-900/30 flex-shrink-0">
              <Gift className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div>
              <h3 className="font-semibold text-foreground text-sm">مكافأة الإحالة</h3>
              <p className="text-sm text-muted-foreground mt-1">
                ادعُ أصدقاءك للاشتراك واحصل على مكافأة{' '}
                <span className="font-bold text-emerald-600 dark:text-emerald-400">
                  {formatCurrency(config.rewardAmount)}
                </span>
                {' '}لكل صديق
                {config.rewardType === 'FIRST_PAYMENT' ? ' (بعد أول دفعة من الصديق)' : ' (عند الموافقة على التسجيل)'}.
              </p>
            </div>
          </div>

          {/* Flow steps */}
          <div className="border-t border-gray-100 dark:border-border pt-3 space-y-3">
            <p className="text-xs font-semibold text-muted-foreground">طريقة العمل</p>
            <div className="flex gap-3">
              <div className="flex-shrink-0 w-6 h-6 rounded-full bg-cyan-100 dark:bg-cyan-900/30 flex items-center justify-center text-xs font-bold text-cyan-600 dark:text-cyan-400">1</div>
              <div>
                <p className="text-sm font-medium text-foreground">مشاركة رمز الإحالة</p>
                <p className="text-xs text-muted-foreground">أرسل الرمز أو رابط التسجيل إلى أصدقائك</p>
              </div>
            </div>
            <div className="flex gap-3">
              <div className="flex-shrink-0 w-6 h-6 rounded-full bg-cyan-100 dark:bg-cyan-900/30 flex items-center justify-center text-xs font-bold text-cyan-600 dark:text-cyan-400">2</div>
              <div>
                <p className="text-sm font-medium text-foreground">يسجل الصديق باستخدام رمزك</p>
                <p className="text-xs text-muted-foreground">يفتح الصديق الرابط أو يدخل رمز الإحالة عند التسجيل</p>
              </div>
            </div>
            <div className="flex gap-3">
              <div className="flex-shrink-0 w-6 h-6 rounded-full bg-cyan-100 dark:bg-cyan-900/30 flex items-center justify-center text-xs font-bold text-cyan-600 dark:text-cyan-400">3</div>
              <div>
                <p className="text-sm font-medium text-foreground">
                  {config.rewardType === 'FIRST_PAYMENT' ? 'يسدد الصديق أول دفعة' : 'توافق الإدارة على التسجيل'}
                </p>
                <p className="text-xs text-muted-foreground">
                  {config.rewardType === 'FIRST_PAYMENT'
                    ? 'تُسجل المكافأة قيد الانتظار ثم تضاف إلى الرصيد عند سداد الصديق فاتورته الأولى'
                    : 'تضاف المكافأة إلى الرصيد مباشرة عند موافقة الإدارة على تسجيل الصديق'}
                </p>
              </div>
            </div>
            <div className="flex gap-3">
              <div className="flex-shrink-0 w-6 h-6 rounded-full bg-emerald-100 dark:bg-emerald-900/30 flex items-center justify-center">
                <CheckCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div>
                <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400">تم استلام المكافأة!</p>
                <p className="text-xs text-muted-foreground">
                  تحصل على مكافأة{' '}
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                    {formatCurrency(config.rewardAmount)}
                  </span>{' '}
                  تُسجل في تبويب سجل المكافآت
                </p>
              </div>
            </div>
          </div>
        </div>
      </CyberCard>

      {/* Stats */}
      {referral?.code && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <CyberCard>
            <div className="text-center py-1">
              <Users className="w-5 h-5 mx-auto text-blue-500 mb-1" />
              <p className="text-xl font-bold text-foreground">
                {referral.stats.totalReferred}
              </p>
              <p className="text-xs text-muted-foreground">الأصدقاء</p>
            </div>
          </CyberCard>
          <CyberCard>
            <div className="text-center py-1">
              <Wallet className="w-5 h-5 mx-auto text-emerald-500 mb-1" />
              <p className="text-xl font-bold text-foreground">
                {formatCurrency(referral.stats.totalRewardsCredited)}
              </p>
              <p className="text-xs text-muted-foreground">المكتسبة</p>
            </div>
          </CyberCard>
          <CyberCard>
            <div className="text-center py-1">
              <Clock className="w-5 h-5 mx-auto text-amber-500 mb-1" />
              <p className="text-xl font-bold text-foreground">
                {formatCurrency(referral.stats.pendingRewardsAmount)}
              </p>
              <p className="text-xs text-muted-foreground">قيد الانتظار</p>
            </div>
          </CyberCard>
        </div>
      )}

      {/* Claim Reward Card */}
      {referral?.code && referral.stats.totalRewardsCredited > 0 && (
        <CyberCard>
          <div className="p-1 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Wallet className="w-5 h-5 text-emerald-500" />
                <span className="font-semibold text-foreground text-sm">صرف المكافآت</span>
              </div>
              <span className="text-lg font-bold text-emerald-600 dark:text-emerald-400">
                {formatCurrency(referral.stats.totalRewardsCredited)}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              تواصل مع الإدارة لصرف مكافأة الإحالة. ستعالج الإدارة عملية الدفع يدويًا.
            </p>
            {yemenMobile(config.adminPhone) ? (
              <a
                href={`https://wa.me/${yemenMobile(config.adminPhone)}?text=${encodeURIComponent(`مرحبًا، أود صرف مكافآت الإحالة الخاصة بي بقيمة ${formatCurrency(referral.stats.totalRewardsCredited)}. يرجى مساعدتي. شكرًا.`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 w-full py-2 rounded-lg bg-success hover:bg-success/90 text-success-foreground text-sm font-medium transition-colors"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                </svg>
                التواصل مع الإدارة عبر واتساب
              </a>
            ) : (
              <p className="text-xs text-center text-muted-foreground py-1">
                تواصل مع الإدارة مباشرة لصرف المكافأة.
              </p>
            )}
          </div>
        </CyberCard>
      )}

      {/* Tabs */}
      {referral?.code && (
        <>
          <div className="flex border-b border-border">
            <button
              onClick={() => setActiveTab('overview')}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                activeTab === 'overview'
                  ? 'border-cyan-500 text-cyan-600 dark:text-cyan-400'
                  : 'border-transparent text-muted-foreground hover:text-gray-700 dark:hover:text-gray-300'
              }`}
            >
              الأصدقاء المسجلون
            </button>
            <button
              onClick={() => setActiveTab('rewards')}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                activeTab === 'rewards'
                  ? 'border-cyan-500 text-cyan-600 dark:text-cyan-400'
                  : 'border-transparent text-muted-foreground hover:text-gray-700 dark:hover:text-gray-300'
              }`}
            >
              سجل المكافآت
            </button>
          </div>

          {/* Tab Content: Recent Referrals */}
          {activeTab === 'overview' && (
            <div className="space-y-2">
              {referral.recentReferrals.length === 0 ? (
                <CyberCard>
                  <div className="text-center py-8">
                    <Users className="w-10 h-10 text-gray-300 dark:text-gray-600 mx-auto mb-2" />
                    <p className="text-sm text-muted-foreground">
                      لم يسجل أي صديق باستخدام رمز الإحالة الخاص بك بعد
                    </p>
                  </div>
                </CyberCard>
              ) : (
                referral.recentReferrals.map((ref) => (
                  <CyberCard key={ref.id}>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-full bg-cyan-100 dark:bg-cyan-900/30 flex items-center justify-center">
                          <Users className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                        </div>
                        <div>
                          <p className="font-medium text-foreground text-sm">{ref.name}</p>
                          <p className="text-xs text-muted-foreground">
                            انضم في {formatDate(ref.createdAt)}
                          </p>
                        </div>
                      </div>
                    </div>
                  </CyberCard>
                ))
              )}
            </div>
          )}

          {/* Tab Content: Rewards History */}
          {activeTab === 'rewards' && (
            <div className="space-y-2">
              {rewards.length === 0 ? (
                <CyberCard>
                  <div className="text-center py-8">
                    <Wallet className="w-10 h-10 text-gray-300 dark:text-gray-600 mx-auto mb-2" />
                    <p className="text-sm text-muted-foreground">
                      لا يوجد سجل مكافآت بعد
                    </p>
                  </div>
                </CyberCard>
              ) : (
                rewards.map((reward) => (
                  <CyberCard key={reward.id}>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className={`w-8 h-8 rounded-full flex items-center justify-center ${
                          reward.status === 'CREDITED'
                            ? 'bg-emerald-100 dark:bg-emerald-900/30'
                            : reward.status === 'PENDING'
                            ? 'bg-amber-100 dark:bg-amber-900/30'
                            : 'bg-muted'
                        }`}>
                          {reward.status === 'CREDITED' ? (
                            <CheckCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          ) : reward.status === 'PENDING' ? (
                            <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                          ) : (
                            <AlertCircle className="w-4 h-4 text-gray-400" />
                          )}
                        </div>
                        <div>
                          <p className="font-medium text-foreground text-sm">
                            {reward.referred.name}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {formatDate(reward.createdAt)}
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className={`font-bold text-sm ${
                          reward.status === 'CREDITED'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : reward.status === 'PENDING'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-gray-400'
                        }`}>
                          {reward.status === 'CREDITED' ? '+' : ''}{formatCurrency(reward.amount)}
                        </p>
                        <p className={`text-xs ${
                          reward.status === 'CREDITED'
                            ? 'text-emerald-500'
                            : reward.status === 'PENDING'
                            ? 'text-amber-500'
                            : 'text-gray-400'
                        }`}>
                          {reward.status === 'CREDITED' ? 'مستلمة' : reward.status === 'PENDING' ? 'قيد الانتظار' : 'منتهية الصلاحية'}
                        </p>
                      </div>
                    </div>
                  </CyberCard>
                ))
              )}
            </div>
          )}
        </>
      )}

      {/* Referred By Info */}
      {referral?.referredBy && (
        <CyberCard>
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-purple-100 dark:bg-purple-900/30">
              <Gift className="w-4 h-4 text-purple-600 dark:text-primary" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">أُحلت بواسطة</p>
              <p className="font-medium text-foreground text-sm">{referral.referredBy.name}</p>
            </div>
          </div>
        </CyberCard>
      )}
    </div>
  );
}


