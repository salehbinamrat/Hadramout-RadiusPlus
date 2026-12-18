'use client';
import { sanitizeHtml } from '@/lib/sanitize-html';

import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '@/hooks/useTranslation';
import { formatWIB } from '@/lib/timezone';
import {
  Mail,
  Save,
  Loader2,
  TestTube,
  Eye,
  EyeOff,
  CheckCircle2,
  XCircle,
  Info,
  Book,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  FileText,
  Settings as SettingsIcon,
  Calendar,
  X
} from 'lucide-react';
import { Pagination } from '@/components/Pagination';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { showSuccess, showError } from '@/lib/sweetalert';
import { apiAdmin } from '@/lib/api';
import { Toggle } from '@/components/ui/toggle';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';
import { NumberInput } from '@/components/ui/number-input';

interface EmailSettings {
  id?: string;
  enabled: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPassword: string;
  fromEmail: string;
  fromName: string;
  notifyNewUser: boolean;
  notifyExpired: boolean;
  notifyInvoice: boolean;
  notifyPayment: boolean;
}

interface EmailTemplate {
  id: string;
  name: string;
  type: string;
  subject: string;
  htmlBody: string;
  isActive: boolean;
}

interface EmailTemplatesResponse {
  success: boolean;
  data: EmailTemplate[];
}

interface EmailTestResponse {
  success: boolean;
  error?: string;
}

interface EmailTemplateUpdateResponse {
  success: boolean;
  error?: string;
}

interface EmailHistoryItem {
  id: string;
  status: string;
  sentAt: string;
  toEmail: string;
  toName?: string;
  subject: string;
  error?: string;
  body: string;
}

interface EmailHistoryResponse {
  success: boolean;
  history: EmailHistoryItem[];
  pagination: { totalPages: number };
}

const templateConfig = {
  'registration-confirmation': {
    title: 'تأكيد التسجيل',
    description: 'يُرسل تلقائيًا عند إرسال المشترك لنموذج التسجيل',
    variables: ['{{customerName}}', '{{phone}}', '{{email}}', '{{address}}', '{{profileName}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}', '{{companyAddress}}'],
  },
  'registration-approval': {
    title: 'الموافقة على التسجيل',
    description: 'يُرسل عند موافقة الإدارة على تسجيل مشترك جديد',
    variables: ['{{customerId}}', '{{customerName}}', '{{username}}', '{{password}}', '{{phone}}', '{{email}}', '{{address}}', '{{profileName}}', '{{ipAddress}}', '{{expiredAt}}', '{{installationFee}}', '{{subscriptionType}}', '{{invoiceNumber}}', '{{paymentLink}}', '{{paymentToken}}', '{{baseUrl}}', '{{bankAccounts}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}', '{{companyAddress}}'],
  },
  'admin-create-user': {
    title: 'إنشاء مشترك بواسطة الإدارة',
    description: 'يُرسل عند إنشاء الإدارة لمشترك يدويًا (بدون مسار التسجيل)',
    variables: ['{{customerId}}', '{{customerName}}', '{{username}}', '{{password}}', '{{phone}}', '{{email}}', '{{address}}', '{{profileName}}', '{{area}}', '{{ipAddress}}', '{{expiredDate}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}', '{{companyAddress}}'],
  },
  'installation-invoice': {
    title: 'فاتورة التركيب',
    description: 'يُرسل عند اكتمال التركيب وإصدار الفاتورة',
    variables: ['{{customerId}}', '{{customerName}}', '{{username}}', '{{phone}}', '{{email}}', '{{address}}', '{{invoiceNumber}}', '{{amount}}', '{{dueDate}}', '{{installationFee}}', '{{paymentLink}}', '{{paymentToken}}', '{{baseUrl}}', '{{bankAccounts}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}', '{{companyAddress}}'],
  },
  'invoice-reminder': {
    title: 'الفاتورة الشهرية / تاريخ الاستحقاق',
    description: 'يُرسل تلقائيًا للفواتير الشهرية القريبة من موعد الاستحقاق',
    variables: ['{{customerId}}', '{{customerName}}', '{{username}}', '{{customerUsername}}', '{{phone}}', '{{email}}', '{{address}}', '{{profileName}}', '{{area}}', '{{invoiceNumber}}', '{{amount}}', '{{dueDate}}', '{{daysRemaining}}', '{{paymentLink}}', '{{paymentToken}}', '{{baseUrl}}', '{{bankAccounts}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}', '{{companyAddress}}'],
  },
  'payment-success': {
    title: 'نجاح الدفع',
    description: 'يُرسل تلقائيًا عند سداد الفاتورة بنجاح',
    variables: ['{{customerId}}', '{{customerName}}', '{{username}}', '{{password}}', '{{phone}}', '{{email}}', '{{address}}', '{{profileName}}', '{{ipAddress}}', '{{expiredDate}}', '{{invoiceNumber}}', '{{amount}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}', '{{companyAddress}}'],
  },
  'maintenance-outage': {
    title: 'إشعار عطل أو صيانة',
    description: 'قالب لإرسال تنبيهات الصيانة أو أعطال الشبكة',
    variables: ['{{customerId}}', '{{customerName}}', '{{username}}', '{{phone}}', '{{email}}', '{{address}}', '{{issueType}}', '{{description}}', '{{estimatedTime}}', '{{affectedArea}}', '{{status}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}', '{{baseUrl}}'],
  },
  'maintenance-resolved': {
    title: 'اكتمال الإصلاح',
    description: 'قالب لإبلاغ المشتركين بانتهاء الإصلاح وعودة الخدمة للوضع الطبيعي',
    variables: ['{{customerId}}', '{{customerName}}', '{{username}}', '{{phone}}', '{{email}}', '{{address}}', '{{description}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}', '{{baseUrl}}'],
  },
  'voucher-purchase': {
    title: 'شراء الكرت',
    description: 'يُرسل تلقائيًا بعد سداد طلب الكرت الإلكتروني متضمنًا رمز الكرت',
    variables: ['{{customerName}}', '{{phone}}', '{{email}}', '{{orderNumber}}', '{{profileName}}', '{{duration}}', '{{quantity}}', '{{price}}', '{{totalAmount}}', '{{paymentLink}}', '{{expiryTime}}', '{{voucherCodes}}', '{{purchaseDate}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}', '{{companyAddress}}'],
  },
  'voucher-payment-link': {
    title: 'رابط دفع الكرت',
    description: 'يُرسل عند إنشاء طلب كرت إلكتروني، ويبقى الرابط صالحًا لمدة 24 ساعة',
    variables: ['{{customerName}}', '{{phone}}', '{{email}}', '{{orderNumber}}', '{{profileName}}', '{{duration}}', '{{quantity}}', '{{price}}', '{{totalAmount}}', '{{paymentLink}}', '{{expiryTime}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}', '{{companyAddress}}'],
  },
  'manual-extension': {
    title: 'تمديد يدوي للاشتراك',
    description: 'يُرسل عند تمديد الإدارة لاشتراك المشترك يدويًا',
    variables: ['{{customerName}}', '{{customerUsername}}', '{{profileName}}', '{{area}}', '{{amount}}', '{{newExpiredAt}}', '{{invoiceNumber}}', '{{profileChanged}}', '{{companyName}}', '{{companyPhone}}'],
  },
  'manual-payment-approval': {
    title: 'قبول الدفع اليدوي',
    description: 'يُرسل تلقائيًا عند موافقة الإدارة على تأكيد الدفع اليدوي',
    variables: ['{{customerName}}', '{{customerUsername}}', '{{invoiceNumber}}', '{{amount}}', '{{profileName}}', '{{area}}', '{{expiredDate}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}'],
  },
  'manual-payment-rejection': {
    title: 'رفض الدفع اليدوي',
    description: 'يُرسل تلقائيًا عند رفض الإدارة لتأكيد الدفع اليدوي',
    variables: ['{{customerName}}', '{{customerUsername}}', '{{invoiceNumber}}', '{{profileName}}', '{{area}}', '{{rejectionReason}}', '{{paymentLink}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}'],
  },
  'account-info': {
    title: 'بيانات حساب المشترك',
    description: 'إرسال بيانات حساب المشترك مثل اسم المستخدم وكلمة المرور والتفاصيل الأخرى',
    variables: ['{{customerId}}', '{{customerName}}', '{{username}}', '{{password}}', '{{phone}}', '{{email}}', '{{address}}', '{{profileName}}', '{{area}}', '{{ipAddress}}', '{{expiredDate}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}', '{{companyAddress}}'],
  },
  'auto-renewal-success': {
    title: 'Auto-Renewal ناجح',
    description: 'يُرسل تلقائيًا عند نجاح التجديد التلقائي للاشتراك',
    variables: ['{{customerName}}', '{{customerUsername}}', '{{profileName}}', '{{area}}', '{{amount}}', '{{expiredDate}}', '{{newBalance}}', '{{invoiceNumber}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}'],
  },
  'general-broadcast': {
    title: '📢 تعميم عام للمشتركين',
    description: 'قالب لإرسال الإعلانات أو المعلومات العامة للمشتركين',
    variables: ['{{customerName}}', '{{customerUsername}}', '{{message}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}'],
  },
  'invoice-created': {
    title: 'إشعار فاتورة جديدة',
    description: 'يُرسل عند إصدار فاتورة جديدة من النظام',
    variables: ['{{customerId}}', '{{customerName}}', '{{username}}', '{{phone}}', '{{email}}', '{{address}}', '{{invoiceNumber}}', '{{amount}}', '{{dueDate}}', '{{paymentLink}}', '{{paymentToken}}', '{{baseUrl}}', '{{bankAccounts}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}', '{{companyAddress}}'],
  },
  'invoice-overdue': {
    title: 'Invoice Overdue Reminder',
    description: 'يُرسل عند تجاوز الفاتورة لتاريخ الاستحقاق',
    variables: ['{{customerId}}', '{{customerName}}', '{{username}}', '{{phone}}', '{{email}}', '{{invoiceNumber}}', '{{amount}}', '{{dueDate}}', '{{daysOverdue}}', '{{paymentLink}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}'],
  },
  'maintenance-info': {
    title: 'إشعار صيانة الشبكة',
    description: 'قالب لإرسال إشعارات الصيانة المجدولة',
    variables: ['{{customerName}}', '{{maintenanceDate}}', '{{maintenanceTime}}', '{{duration}}', '{{affectedArea}}', '{{description}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}'],
  },
  'manual_payment_admin': {
    title: 'إشعار الإدارة بدفع يدوي',
    description: 'يُرسل للإدارة عند وصول تأكيد دفع يدوي من مشترك',
    variables: ['{{customerName}}', '{{customerUsername}}', '{{invoiceNumber}}', '{{amount}}', '{{paymentDate}}', '{{paymentMethod}}', '{{bankName}}', '{{accountNumber}}', '{{proofImage}}'],
  },
  'outage_notification': {
    title: 'تنبيه عطل',
    description: 'يُرسل تلقائيًا عند اكتشاف عطل في الشبكة أو الخدمة',
    variables: ['{{customerName}}', '{{customerUsername}}', '{{outageType}}', '{{affectedArea}}', '{{description}}', '{{estimatedTime}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}'],
  },
  'payment_receipt': {
    title: '🧾 إثبات الدفع',
    description: 'يُرسل كإيصال رسمي لتأكيد استلام الدفعة',
    variables: ['{{customerName}}', '{{customerUsername}}', '{{invoiceNumber}}', '{{amount}}', '{{paymentDate}}', '{{paymentMethod}}', '{{receiptNumber}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}'],
  },
  'payment-confirmed': {
    title: 'تأكيد استلام الدفعة',
    description: 'يُرسل عند تأكيد الدفعة واستلامها',
    variables: ['{{customerName}}', '{{customerUsername}}', '{{invoiceNumber}}', '{{amount}}', '{{paymentDate}}', '{{expiredDate}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}'],
  },
  'payment-reminder-general': {
    title: 'تذكير عام بالسداد',
    description: 'قالب عام للتذكير بالدفعات المستحقة قريبًا',
    variables: ['{{customerName}}', '{{customerUsername}}', '{{invoiceNumber}}', '{{amount}}', '{{dueDate}}', '{{daysRemaining}}', '{{paymentLink}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}'],
  },
  'payment-warning': {
    title: 'تحذير دفعة متأخرة',
    description: 'يُرسل كتنبيه للدفعات المتأخرة عن السداد',
    variables: ['{{customerName}}', '{{customerUsername}}', '{{invoiceNumber}}', '{{amount}}', '{{dueDate}}', '{{paymentLink}}', '{{suspensionDate}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}'],
  },
  'promo-offer': {
    title: 'العروض والتخفيضات الخاصة',
    description: 'قالب لإرسال العروض والتخفيضات الخاصة للمشتركين',
    variables: ['{{customerName}}', '{{promoTitle}}', '{{promoDescription}}', '{{discount}}', '{{validUntil}}', '{{termsConditions}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}'],
  },
  'thank-you': {
    title: 'رسالة شكر',
    description: 'قالب رسالة شكر للمشتركين',
    variables: ['{{customerName}}', '{{customerUsername}}', '{{message}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}'],
  },
  'upgrade-notification': {
    title: 'إشعار ترقية الباقة',
    description: 'يُرسل عند قيام المشترك بترقية باقة اشتراكه',
    variables: ['{{customerName}}', '{{customerUsername}}', '{{oldProfile}}', '{{newProfile}}', '{{newSpeed}}', '{{newPrice}}', '{{effectiveDate}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}'],
  },
  'voucher-purchase-success': {
    title: 'شراء الكروت (احتياطي)',
    description: 'يُستخدم فقط في حال عدم توفر قالب شراء الكرت أو تعطيله',
    variables: ['{{customerName}}', '{{phone}}', '{{email}}', '{{orderNumber}}', '{{profileName}}', '{{duration}}', '{{quantity}}', '{{price}}', '{{totalAmount}}', '{{paymentLink}}', '{{expiryTime}}', '{{voucherCodes}}', '{{purchaseDate}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}', '{{companyAddress}}'],
  },
  'welcome-message': {
    title: 'ترحيب بالمشتركين الجدد',
    description: 'رسالة ترحيب للمشتركين الجدد عند انضمامهم',
    variables: ['{{customerName}}', '{{customerUsername}}', '{{profileName}}', '{{expiredAt}}', '{{supportContact}}', '{{companyName}}', '{{companyPhone}}', '{{companyEmail}}', '{{companyAddress}}'],
  },
};

const templateTypes = Object.keys(templateConfig) as (keyof typeof templateConfig)[];

export default function EmailSettingsPage() {
  const { t } = useTranslation();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const { data: settingsData, isLoading: loading } = useApiQuery<EmailSettings>('/api/settings/email', { staleTime: 300000 });
  const { data: templatesResponse, isLoading: loadingTemplates } = useApiQuery<EmailTemplatesResponse>('/api/settings/email/templates', { staleTime: 300000 });
  const [activeTab, setActiveTab] = useState<'settings' | 'templates' | 'history'>('settings');

  const [settings, setSettings] = useState<EmailSettings>({
    enabled: false,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 587,
    smtpSecure: false,
    smtpUser: '',
    smtpPassword: '',
    fromEmail: '',
    fromName: 'RADIUS Notification',
    notifyNewUser: true,
    notifyExpired: true,
    notifyInvoice: true,
    notifyPayment: true,
  });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showTutorial, setShowTutorial] = useState(true);
  const [testEmail, setTestEmail] = useState('');

  // Templates state
  const [templates, setTemplates] = useState<Record<string, EmailTemplate>>({});
  const [savingTemplate, setSavingTemplate] = useState<string | null>(null);
  const [activeTemplateTab, setActiveTemplateTab] = useState<string>('registration-approval');
  const [_previewTemplate, _setPreviewTemplate] = useState<string | null>(null);
  const [_previewHtml, _setPreviewHtml] = useState<string>('');

  useEffect(() => {
    if (settingsData) {
      setSettings(settingsData);
    }
  }, [settingsData]);

  useEffect(() => {
    if (templatesResponse?.success) {
      const templatesMap: Record<string, EmailTemplate> = {};
      templatesResponse.data.forEach((t: EmailTemplate) => {
        templatesMap[t.type] = t;
      });
      setTemplates(templatesMap);
    }
  }, [templatesResponse]);

  const handleSave = async () => {
    setSaving(true);
    try {
      await apiAdmin('/api/settings/email', {
        method: 'POST',
        body: JSON.stringify(settings),
      });

      addToast({ type: 'success', title: t('emailSettings.messages.saved'), description: t('emailSettings.messages.savedDesc') });
      queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/settings/email') });
    } catch (error: unknown) {
      if (error instanceof Error && error.message?.includes('401')) {
        addToast({ type: 'warning', title: t('emailSettings.messages.sessionExpired'), description: t('emailSettings.messages.sessionExpiredDesc') });
        window.location.href = '/admin/login';
        return;
      }
      addToast({ type: 'error', title: t('emailSettings.test.failed'), description: (error instanceof Error ? error.message : String(error)) || t('emailSettings.messages.saveFailed') });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (!testEmail) {
      addToast({ type: 'warning', title: t('emailSettings.test.title'), description: t('emailSettings.test.emailRequired') });
      return;
    }

    setTesting(true);
    try {
      const data = await apiAdmin<EmailTestResponse>('/api/settings/email/test', {
        method: 'POST',
        body: JSON.stringify({ email: testEmail }),
      });

      if (data.success) {
        addToast({ type: 'success', title: t('emailSettings.test.success'), description: t('emailSettings.test.successDesc').replace('{email}', testEmail) });
      } else {
        addToast({ type: 'error', title: t('emailSettings.test.failed'), description: data.error });
      }
    } catch (error: unknown) {
      addToast({ type: 'error', title: 'Error!', description: error instanceof Error ? error.message : String(error) });
    } finally {
      setTesting(false);
    }
  };

  const handleUpdateTemplate = async (type: string, subject: string, htmlBody: string) => {
    const template = templates[type];
    if (!template) return;

    setSavingTemplate(type);
    try {
      const data = await apiAdmin<EmailTemplateUpdateResponse>(`/api/settings/email/templates/${template.id}`, {
        method: 'PUT',
        body: JSON.stringify({ subject, htmlBody }),
      });

      if (data.success) {
        showSuccess('Template updated successfully!');
        queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/settings/email/templates') });
      } else {
        showError(data.error || t('settings.failedUpdateTemplate'));
      }
    } catch (error: unknown) {
      console.error('Update template error:', error);
      showError((error instanceof Error ? error.message : String(error)) || t('settings.failedUpdateTemplate'));
    } finally {
      setSavingTemplate(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="w-12 h-12 animate-spin text-brand-500 dark:text-brand-500 dark:drop- relative z-10" />
      </div>
    );
  }

  return (
    <div className="bg-background relative">
      <div className="relative z-10 space-y-6">
        {/* Header */}
        <div>
          <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground tracking-tight flex items-center gap-3">
            <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><Mail className="h-5 w-5" /></span>
            {t('emailSettings.title')}
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">
            {t('emailSettings.subtitle')}
          </p>
        </div>

        {/* Tabs */}
        <div className="border-b border-border">
          <div className="flex flex-wrap gap-1 sm:gap-2">
            <button
              onClick={() => setActiveTab('settings')}
              className={`pb-2 px-2 sm:px-3 text-xs sm:text-sm font-medium border-b-2 transition-colors ${activeTab === 'settings'
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
            >
              <SettingsIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4 inline mr-1" />
              {t('emailSettings.tabs.settings')}
            </button>
            <button
              onClick={() => setActiveTab('templates')}
              className={`pb-2 px-2 sm:px-3 text-xs sm:text-sm font-medium border-b-2 transition-colors ${activeTab === 'templates'
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
            >
              <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4 inline mr-1" />
              {t('emailSettings.tabs.templates')}
            </button>
            <button
              onClick={() => setActiveTab('history')}
              className={`pb-2 px-2 sm:px-3 text-xs sm:text-sm font-medium border-b-2 transition-colors ${activeTab === 'history'
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
            >
              <Calendar className="w-3.5 h-3.5 sm:w-4 sm:h-4 inline mr-1" />
              {t('emailSettings.tabs.history')}
            </button>
          </div>
        </div>

        {/* Tab Content */}
        {activeTab === 'settings' ? (
          <>
            {/* Tutorial Section */}
            <div className="bg-blue-50 dark:bg-blue-900/20 rounded-lg border border-primary/30">
              <button
                onClick={() => setShowTutorial(!showTutorial)}
                className="w-full px-4 py-3 flex items-center justify-between text-left"
              >
                <div className="flex items-center gap-2">
                  <Book className="w-4 h-4 text-primary dark:text-primary" />
                  <span className="text-sm font-medium text-blue-900 dark:text-blue-100">
                    {t('emailSettings.tutorial.title')}
                  </span>
                </div>
                {showTutorial ? (
                  <ChevronUp className="w-4 h-4 text-primary dark:text-primary" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-primary dark:text-primary" />
                )}
              </button>

              {showTutorial && (
                <div className="px-4 pb-4 space-y-3">
                  <div className="bg-card rounded-lg p-4 space-y-3">
                    <h3 className="font-medium text-sm text-foreground">
                      {t('emailSettings.tutorial.subtitle')}
                    </h3>

                    <div className="space-y-3 text-xs">
                      <div className="flex gap-3">
                        <div className="flex-shrink-0 w-6 h-6 rounded-full bg-primary/20 dark:bg-blue-900 text-primary dark:text-primary flex items-center justify-center font-bold">
                          1
                        </div>
                        <div className="flex-1">
                          <p className="font-medium text-foreground mb-1">
                            {t('emailSettings.tutorial.step1Title')}
                          </p>
                          <p className="text-muted-foreground">
                            افتح <a href="https://myaccount.google.com/security" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline inline-flex items-center gap-1">
                              Google Account Security <ExternalLink className="w-3 h-3" />
                            </a> ← اختر «التحقق بخطوتين (2-Step Verification)» ← تفعيل
                          </p>
                        </div>
                      </div>

                      <div className="flex gap-3">
                        <div className="flex-shrink-0 w-6 h-6 rounded-full bg-primary/20 dark:bg-blue-900 text-primary dark:text-primary flex items-center justify-center font-bold">
                          2
                        </div>
                        <div className="flex-1">
                          <p className="font-medium text-foreground mb-1">
                            {t('emailSettings.tutorial.step2Title')}
                          </p>
                          <p className="text-muted-foreground mb-2">
                            في صفحة الأمان (Security)، اختر <strong>«كلمات مرور التطبيقات (App passwords)»</strong>
                          </p>
                          <div className="bg-card p-2 rounded border border-border">
                            <p className="text-foreground mb-1">• App name: <code className="bg-gray-100 dark:bg-slate-800 px-1.5 py-0.5 rounded text-blue-600 dark:text-blue-400 font-mono text-xs">RADIUS System</code></p>
                            <p className="text-foreground">• Device: <code className="bg-gray-100 dark:bg-slate-800 px-1.5 py-0.5 rounded text-blue-600 dark:text-blue-400 font-mono text-xs">Web Server</code></p>
                          </div>
                        </div>
                      </div>

                      <div className="flex gap-3">
                        <div className="flex-shrink-0 w-6 h-6 rounded-full bg-primary/20 dark:bg-blue-900 text-primary dark:text-primary flex items-center justify-center font-bold">
                          3
                        </div>
                        <div className="flex-1">
                          <p className="font-medium text-foreground mb-1">
                            {t('emailSettings.tutorial.step3Title')}
                          </p>
                          <p className="text-muted-foreground">
                            انسخ كلمة المرور المُنشأة (16 حرفًا) والصقها في حقل <strong>كلمة مرور SMTP</strong> أدناه
                          </p>
                        </div>
                      </div>

                      <div className="flex gap-3">
                        <div className="flex-shrink-0 w-6 h-6 rounded-full bg-primary/20 dark:bg-blue-900 text-primary dark:text-primary flex items-center justify-center font-bold">
                          4
                        </div>
                        <div className="flex-1">
                          <p className="font-medium text-foreground mb-1">
                            {t('emailSettings.tutorial.step4Title')}
                          </p>
                          <p className="text-muted-foreground">
                            أكمل النموذج أدناه، وفعّل «تفعيل إشعارات البريد الإلكتروني»، ثم اضغط «اختبار البريد» للتحقق
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="bg-warning/10 border border-warning/30 rounded p-3 mt-3">
                      <div className="flex gap-2">
                        <Info className="w-4 h-4 text-warning dark:text-warning flex-shrink-0 mt-0.5" />
                        <div className="text-xs text-yellow-800 dark:text-yellow-200">
                          <p className="font-medium mb-1">ملاحظات مهمة:</p>
                          <ul className="list-disc pl-4 space-y-1">
                            <li>استخدم كلمة مرور التطبيقات (App Password) وليس كلمة مرور Gmail العادية</li>
                            <li>المنفذ 587 لبروتوكول TLS، والمنفذ 465 لبروتوكول SSL</li>
                            <li>لا حاجة لتفعيل «الوصول للتطبيقات الأقل أمانًا» عند استخدام كلمة مرور التطبيقات (App Password)</li>
                          </ul>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Main Form */}
            <div className="ao-card p-4">
              <div className="space-y-4">
                {/* Enable Toggle */}
                <div className="flex items-center justify-between pb-4 border-b dark:border-border">
                  <div>
                    <label className="text-sm font-medium text-foreground">
                      {t('emailSettings.smtp.enableEmail')}
                    </label>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {t('emailSettings.smtp.enableEmailDesc')}
                    </p>
                  </div>
                  <Toggle checked={settings.enabled} onChange={(v) => setSettings({ ...settings, enabled: v })} />
                </div>

                {/* SMTP Configuration */}
                <div className="space-y-3">
                  <h3 className="text-sm font-medium text-foreground">
                    {t('emailSettings.smtp.title')}
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="col-span-2">
                      <label className="block text-xs font-medium mb-1">{t('emailSettings.smtp.host')} *</label>
                      <input
                        type="text"
                        value={settings.smtpHost}
                        onChange={(e) => setSettings({ ...settings, smtpHost: e.target.value })}
                        placeholder="smtp.gmail.com"
                        className="w-full px-3 py-2 text-sm border dark:border-gray-700 rounded dark:bg-input"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">{t('emailSettings.smtp.port')} *</label>
                      <NumberInput
                        type="number"
                        value={settings.smtpPort}
                        onChange={(e) => setSettings({ ...settings, smtpPort: parseInt(e.target.value) })}
                        placeholder="587"
                        className="w-full px-3 py-2 text-sm border dark:border-gray-700 rounded dark:bg-input"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="smtpSecure"
                      checked={settings.smtpSecure}
                      onChange={(e) => setSettings({ ...settings, smtpSecure: e.target.checked })}
                      className="rounded border-gray-300"
                    />
                    <label htmlFor="smtpSecure" className="text-xs text-muted-foreground dark:text-muted-foreground">
                      {t('emailSettings.smtp.useSsl')}
                    </label>
                  </div>

                  <div>
                    <label className="block text-xs font-medium mb-1">{t('emailSettings.smtp.username')} *</label>
                    <input
                      type="email"
                      value={settings.smtpUser}
                      onChange={(e) => setSettings({ ...settings, smtpUser: e.target.value })}
                      placeholder="your-email@gmail.com"
                      className="w-full px-3 py-2 text-sm border dark:border-gray-700 rounded dark:bg-input"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium mb-1">{t('emailSettings.smtp.password')} *</label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={settings.smtpPassword}
                        onChange={(e) => setSettings({ ...settings, smtpPassword: e.target.value })}
                        placeholder="16-digit app password"
                        className="w-full px-3 py-2 pr-10 text-sm border dark:border-gray-700 rounded dark:bg-input font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      {t('emailSettings.smtp.passwordHint')}
                    </p>
                  </div>
                </div>

                {/* Sender Information */}
                <div className="space-y-3 pt-4 border-t dark:border-border">
                  <h3 className="text-sm font-medium text-foreground">
                    {t('emailSettings.sender.title')}
                  </h3>

                  <div>
                    <label className="block text-xs font-medium mb-1">{t('emailSettings.smtp.fromEmail')} *</label>
                    <input
                      type="email"
                      value={settings.fromEmail}
                      onChange={(e) => setSettings({ ...settings, fromEmail: e.target.value })}
                      placeholder="noreply@yourdomain.com"
                      className="w-full px-3 py-2 text-sm border dark:border-gray-700 rounded dark:bg-input"
                    />
                    <p className="text-xs text-muted-foreground mt-1">
                      {t('emailSettings.smtp.fromEmailHint')}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium mb-1">{t('emailSettings.smtp.fromName')}</label>
                    <input
                      type="text"
                      value={settings.fromName}
                      onChange={(e) => setSettings({ ...settings, fromName: e.target.value })}
                      placeholder="RADIUS Notification"
                      className="w-full px-3 py-2 text-sm border dark:border-gray-700 rounded dark:bg-input"
                    />
                  </div>
                </div>

                {/* Notification Types */}
                <div className="space-y-3 pt-4 border-t dark:border-border">
                  <h3 className="text-sm font-medium text-foreground">
                    {t('emailSettings.notifications.title')}
                  </h3>

                  <div className="space-y-2">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={settings.notifyNewUser}
                        onChange={(e) => setSettings({ ...settings, notifyNewUser: e.target.checked })}
                        className="rounded border-gray-300"
                      />
                      <span className="text-xs text-foreground">
                        <CheckCircle2 className="w-3 h-3 inline mr-1 text-success" />
                        {t('emailSettings.notifications.newUser')}
                      </span>
                    </label>

                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={settings.notifyExpired}
                        onChange={(e) => setSettings({ ...settings, notifyExpired: e.target.checked })}
                        className="rounded border-gray-300"
                      />
                      <span className="text-xs text-foreground">
                        <XCircle className="w-3 h-3 inline mr-1 text-orange-600" />
                        {t('emailSettings.notifications.expired')}
                      </span>
                    </label>

                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={settings.notifyInvoice}
                        onChange={(e) => setSettings({ ...settings, notifyInvoice: e.target.checked })}
                        className="rounded border-gray-300"
                      />
                      <span className="text-xs text-foreground">
                        <Mail className="w-3 h-3 inline mr-1 text-primary" />
                        {t('emailSettings.notifications.invoice')}
                      </span>
                    </label>

                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={settings.notifyPayment}
                        onChange={(e) => setSettings({ ...settings, notifyPayment: e.target.checked })}
                        className="rounded border-gray-300"
                      />
                      <span className="text-xs text-foreground">
                        <CheckCircle2 className="w-3 h-3 inline mr-1 text-success" />
                        {t('emailSettings.notifications.payment')}
                      </span>
                    </label>
                  </div>
                </div>

                {/* Test Email Section */}
                <div className="pt-4 border-t dark:border-border">
                  <h3 className="text-sm font-medium text-foreground mb-3">
                    {t('emailSettings.test.title')}
                  </h3>
                  <div className="flex gap-2">
                    <input
                      type="email"
                      value={testEmail}
                      onChange={(e) => setTestEmail(e.target.value)}
                      placeholder={t('emailSettings.test.placeholder')}
                      className="flex-1 px-3 py-2 text-sm border dark:border-gray-700 rounded dark:bg-input"
                    />
                    <button
                      onClick={handleTest}
                      disabled={testing || !settings.enabled}
                      className="px-4 py-2 text-sm ao-gradient-primary hover:brightness-110 text-white rounded disabled:opacity-50 flex items-center gap-2"
                    >
                      {testing ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          {t('emailSettings.test.sending')}
                        </>
                      ) : (
                        <>
                          <TestTube className="w-4 h-4" />
                          {t('emailSettings.test.button')}
                        </>
                      )}
                    </button>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">
                    {t('emailSettings.test.hint')}
                  </p>
                </div>

                {/* Action Buttons */}
                <div className="flex justify-end gap-2 pt-4 border-t border-border">
                  <button
                    onClick={handleSave}
                    disabled={saving}
                    className="px-4 py-2 text-sm ao-gradient-primary hover:brightness-110 text-white rounded disabled:opacity-50 flex items-center gap-2"
                  >
                    {saving ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        {t('emailSettings.buttons.saving')}
                      </>
                    ) : (
                      <>
                        <Save className="w-4 h-4" />
                        {t('emailSettings.buttons.save')}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </>
        ) : activeTab === 'templates' ? (
          <TemplatesTab
            templates={templates}
            loadingTemplates={loadingTemplates}
            savingTemplate={savingTemplate}
            activeTemplateTab={activeTemplateTab}
            setActiveTemplateTab={setActiveTemplateTab}
            handleUpdateTemplate={handleUpdateTemplate}
          />
        ) : (
          <HistoryTab />
        )}
      </div>
    </div>
  );
}

// Templates Tab Component
interface TemplateConfigEntry {
  title: string;
  description: string;
  variables: string[];
}

interface TemplatesTabProps {
  templates: Record<string, EmailTemplate>;
  loadingTemplates: boolean;
  savingTemplate: string | null;
  activeTemplateTab: string;
  setActiveTemplateTab: (tab: string) => void;
  handleUpdateTemplate: (type: string, subject: string, htmlBody: string) => Promise<void>;
}

function TemplatesTab({
  templates,
  loadingTemplates,
  savingTemplate,
  activeTemplateTab,
  setActiveTemplateTab,
  handleUpdateTemplate,
}: TemplatesTabProps) {
  const { t } = useTranslation();
  const [previewHtml, setPreviewHtml] = useState('');
  const [showPreview, setShowPreview] = useState(false);

  // Map template type to translation key
  const getTemplateTitle = (type: string): string => {
    const titleMap: Record<string, string> = {
      'registration-confirmation': t('emailSettings.templates.registrationConfirmation'),
      'registration-approval': t('emailSettings.templates.registrationApproval'),
      'admin-create-user': t('emailSettings.templates.adminCreateUser'),
      'installation-invoice': t('emailSettings.templates.installationInvoice'),
      'invoice-reminder': t('emailSettings.templates.invoiceReminder'),
      'payment-success': t('emailSettings.templates.paymentSuccess'),
      'maintenance-outage': t('emailSettings.templates.maintenanceOutage'),
      'maintenance-resolved': t('emailSettings.templates.maintenanceResolved'),
      'voucher-purchase': t('emailSettings.templates.voucherPurchase'),
      'voucher-payment-link': t('emailSettings.templates.voucherPaymentLink'),
      'manual-extension': t('emailSettings.templates.manualExtension'),
      'manual-payment-approval': t('emailSettings.templates.manualPaymentApproval'),
      'manual-payment-rejection': t('emailSettings.templates.manualPaymentRejection'),
    };
    return titleMap[type] || templateConfig[type as keyof typeof templateConfig]?.title || type;
  };

  const _getTemplateDesc = (type: string): string => {
    const descMap: Record<string, string> = {
      'registration-confirmation': t('emailSettings.templates.registrationConfirmationDesc'),
      'registration-approval': t('emailSettings.templates.registrationApprovalDesc'),
      'admin-create-user': t('emailSettings.templates.adminCreateUserDesc'),
      'installation-invoice': t('emailSettings.templates.installationInvoiceDesc'),
      'invoice-reminder': t('emailSettings.templates.invoiceReminderDesc'),
      'payment-success': t('emailSettings.templates.paymentSuccessDesc'),
      'maintenance-outage': t('emailSettings.templates.maintenanceOutageDesc'),
      'maintenance-resolved': t('emailSettings.templates.maintenanceResolvedDesc'),
      'voucher-purchase': t('emailSettings.templates.voucherPurchaseDesc'),
      'voucher-payment-link': t('emailSettings.templates.voucherPaymentLinkDesc'),
      'manual-extension': t('emailSettings.templates.manualExtensionDesc'),
      'manual-payment-approval': t('emailSettings.templates.manualPaymentApprovalDesc'),
      'manual-payment-rejection': t('emailSettings.templates.manualPaymentRejectionDesc'),
    };
    return descMap[type] || templateConfig[type as keyof typeof templateConfig]?.description || '';
  };

  const handlePreview = (htmlBody: string) => {
    // Replace sample variables with sample data
    const sampleData: Record<string, string> = {
      '{{customerId}}': '',
      '{{customerName}}': 'John Doe',
      '{{username}}': '',
      '{{password}}': '',
      '{{phone}}': '',
      '{{email}}': 'john@example.com',
      '{{address}}': 'المكلا، حضرموت، اليمن',
      '{{profileName}}': 'باقة ذهبية 20 ميجا',
      '{{ipAddress}}': '10.10.10.100',
      '{{expiredAt}}': '31 يناير 2026',
      '{{installationFee}}': '250.000',
      '{{subscriptionType}}': 'POSTPAID',
      '{{invoiceNumber}}': 'INV-202501-0001',
      '{{amount}}': '350.000',
      '{{dueDate}}': '15 يناير 2026',
      '{{daysRemaining}}': '7',
      '{{paymentLink}}': 'https://example.com/pay/PAY-123ABC',
      '{{paymentToken}}': 'PAY-123ABC',
      '{{baseUrl}}': 'https://example.com',
      '{{bankAccounts}}': `
        <div style="background-color: #f8f9fa; border-radius: 8px; padding: 20px; margin: 20px 0;">
          <h3 style="color: #333; font-size: 16px; margin: 0 0 15px 0;">🏦 الحسابات البنكية للتحويل اليدوي:</h3>
          <div style="background-color: white; border-left: 4px solid #4facfe; padding: 12px; margin: 10px 0; border-radius: 4px;">
            <div style="color: #666; font-size: 13px; margin-bottom: 5px;">الحساب البنكي 1</div>
            <div style="color: #333; font-size: 15px; font-weight: bold; margin-bottom: 3px;">Bank BCA</div>
            <div style="color: #333; font-size: 16px; font-family: monospace; margin-bottom: 3px;">—</div>
            <div style="color: #666; font-size: 13px;">باسم شبكة حضرموت للإنترنت</div>
          </div>
          <div style="background-color: white; border-left: 4px solid #4facfe; padding: 12px; margin: 10px 0; border-radius: 4px;">
            <div style="color: #666; font-size: 13px; margin-bottom: 5px;">الحساب البنكي 2</div>
            <div style="color: #333; font-size: 15px; font-weight: bold; margin-bottom: 3px;">Bank Mandiri</div>
            <div style="color: #333; font-size: 16px; font-family: monospace; margin-bottom: 3px;">9876543210</div>
            <div style="color: #666; font-size: 13px;">باسم شبكة حضرموت للإنترنت</div>
          </div>
        </div>
      `,
      '{{companyName}}': 'حضرموت راديوس',
      '{{companyPhone}}': '',
      '{{companyEmail}}': 'info@hadramout-radius.example',
      '{{companyAddress}}': 'المكلا، حضرموت، اليمن',
      '{{voucherCodes}}': 'VCHR-ABC123, VCHR-DEF456',
      '{{price}}': '50.000',
      '{{quantity}}': '2',
      '{{totalAmount}}': '100.000',
      '{{purchaseDate}}': '17 ديسمبر 2025',
      '{{expiryDate}}': '17 يناير 2026',
      '{{duration}}': '30 يومًا',
      '{{orderToken}}': 'ORD-XYZ789',
      '{{expiryTime}}': '24 ساعة',
      '{{issueType}}': 'Maintenance',
      '{{description}}': 'صيانة أنظمة الشبكة',
      '{{estimatedTime}}': 'ساعتان',
      '{{affectedArea}}': 'منطقة المكلا - حضرموت',
    };

    let preview = htmlBody;
    Object.entries(sampleData).forEach(([key, value]) => {
      preview = preview.replace(new RegExp(key, 'g'), value);
    });

    setPreviewHtml(preview);
    setShowPreview(true);
  };

  if (loadingTemplates) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Template Type Tabs - Responsive with flex-wrap on mobile */}
      <div className="ao-card">
        <div className="border-b border-border px-2 sm:px-4 py-2">
          <div className="flex flex-wrap gap-1.5 sm:gap-2">
            {templateTypes.map((type) => {
              return (
                <button
                  key={type}
                  onClick={() => setActiveTemplateTab(type)}
                  className={`px-2.5 sm:px-3 py-1.5 sm:py-2 text-[11px] sm:text-xs font-medium rounded transition-colors ${activeTemplateTab === type
                    ? 'bg-primary/10 dark:bg-primary/20 text-primary dark:text-violet-200'
                    : 'bg-muted text-muted-foreground dark:text-muted-foreground hover:bg-muted'
                    }`}
                >
                  {getTemplateTitle(type)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Template Editor */}
        <TemplateEditor
          type={activeTemplateTab}
          template={templates[activeTemplateTab]}
          config={templateConfig[activeTemplateTab as keyof typeof templateConfig]}
          savingTemplate={savingTemplate}
          handleUpdateTemplate={handleUpdateTemplate}
          onPreview={handlePreview}
        />
      </div>

      {/* Preview Modal */}
      {showPreview && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" onClick={() => setShowPreview(false)}>
          <div className="bg-card rounded-[20px] shadow-lg max-w-[calc(100%-2rem)] sm:max-w-4xl w-full max-h-[90vh] flex flex-col border border-border" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-4 border-b dark:border-gray-700">
              <h3 className="text-lg font-semibold text-foreground flex items-center gap-2">
                <Eye className="w-5 h-5" />
                Email Preview - {getTemplateTitle(activeTemplateTab)}
              </h3>
              <button
                onClick={() => setShowPreview(false)}
                className="text-muted-foreground hover:text-foreground"
               aria-label="إغلاق">
                <XCircle className="w-6 h-6" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4">
              <div className="bg-muted rounded-lg p-4">
                <iframe
                  srcDoc={previewHtml}
                  className="w-full h-[600px] bg-card rounded border-0"
                  title="Email Preview"
                  sandbox=""
                  referrerPolicy="no-referrer"
                />
              </div>
            </div>
            <div className="flex justify-end p-4 border-t dark:border-gray-700">
              <button
                onClick={() => setShowPreview(false)}
                className="px-4 py-2 bg-gray-500 hover:bg-muted text-foreground rounded-lg transition-colors"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Template Editor Component
interface TemplateEditorProps {
  type: string;
  template: EmailTemplate | undefined;
  config: TemplateConfigEntry;
  savingTemplate: string | null;
  handleUpdateTemplate: (type: string, subject: string, htmlBody: string) => Promise<void>;
  onPreview: (htmlBody: string) => void;
}

function TemplateEditor({ type, template, config, savingTemplate, handleUpdateTemplate, onPreview }: TemplateEditorProps) {
  const { t } = useTranslation();
  const [subject, setSubject] = useState('');
  const [htmlBody, setHtmlBody] = useState('');

  useEffect(() => {
    if (template) {
      setSubject(template.subject);
      setHtmlBody(template.htmlBody);
    }
  }, [template]);

  if (!config) return null;

  const isChanged = template && (subject !== template.subject || htmlBody !== template.htmlBody);

  const insertVariable = (variable: string, target: 'subject' | 'body') => {
    if (target === 'subject') {
      const input = document.getElementById(`subject-${type}`) as HTMLInputElement;
      if (input) {
        const start = input.selectionStart || 0;
        const end = input.selectionEnd || 0;
        const newText = subject.slice(0, start) + variable + subject.slice(end);
        setSubject(newText);
        setTimeout(() => {
          input.selectionStart = input.selectionEnd = start + variable.length;
          input.focus();
        }, 0);
      }
    } else {
      const textarea = document.getElementById(`body-${type}`) as HTMLTextAreaElement;
      if (textarea) {
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const newText = htmlBody.slice(0, start) + variable + htmlBody.slice(end);
        setHtmlBody(newText);
        setTimeout(() => {
          textarea.selectionStart = textarea.selectionEnd = start + variable.length;
          textarea.focus();
        }, 0);
      }
    }
  };

  return (
    <div className="p-3 sm:p-4 md:p-6 space-y-4 sm:space-y-6">
      {!template ? (
        <div className="text-center py-12 sm:py-16 text-muted-foreground">
          <FileText className="w-12 h-12 sm:w-16 sm:h-16 mx-auto mb-3 opacity-30" />
          <p className="text-sm sm:text-base">{t('settings.templateNotCreated')}</p>
          <p className="text-xs sm:text-sm mt-1">{t('settings.refreshForDefault')}</p>
        </div>
      ) : (
        <>
          {/* Description */}
          <div className="flex items-start gap-2 sm:gap-3 bg-primary/10 p-3 sm:p-4 rounded-lg border border-primary/30">
            <Info className="w-4 h-4 sm:w-5 sm:h-5 text-primary dark:text-primary flex-shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm text-blue-800 dark:text-blue-200 flex-1 min-w-0">
              <p className="font-medium mb-1 break-words">{config.description}</p>
              <p>Status: {template.isActive ? 'نشط' : 'غير نشط'}</p>
            </div>
          </div>

          {/* Variables */}
          <div>
            <label className="block text-xs sm:text-sm font-medium text-foreground mb-2">
              المتغيرات المتاحة (اضغط للإدراج)
            </label>
            <div className="bg-muted p-2 sm:p-3 rounded-lg border border-border">
              <div className="flex flex-wrap gap-1 sm:gap-1.5">
                {config.variables.map((variable: string) => (
                  <button
                    key={variable}
                    type="button"
                    onClick={() => insertVariable(variable, 'body')}
                    className="px-2 py-1 text-[11px] bg-card dark:bg-input hover:bg-primary/10 dark:hover:bg-primary/20 border border-border rounded font-mono transition-colors"
                  >
                    {variable}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Subject */}
          <div>
            <label className="block text-xs font-medium text-foreground mb-1">
              Email Subject *
            </label>
            <input
              id={`subject-${type}`}
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-border rounded-lg bg-card focus:ring-1 focus:ring-primary focus:border-primary"
              placeholder="عنوان الرسالة مع المتغيرات {{variables}}"
            />
          </div>

          {/* HTML Body */}
          <div>
            <label className="block text-xs font-medium text-foreground mb-1">
              HTML Body *
            </label>
            <textarea
              id={`body-${type}`}
              value={htmlBody}
              onChange={(e) => setHtmlBody(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono bg-card border border-border rounded-lg focus:ring-1 focus:ring-primary focus:border-primary resize-none"
              rows={16}
              placeholder="محتوى رسالة HTML مع المتغيرات {{variables}}"
            />
            <p className="text-[11px] text-muted-foreground mt-1">
              {htmlBody.length} حرف | يمكنك استخدام HTML للتنسيق
            </p>
          </div>

          {/* Action Buttons */}
          <div className="flex justify-between items-center pt-2">
            <button
              onClick={() => onPreview(htmlBody)}
              disabled={!htmlBody}
              className="px-4 py-2 text-sm font-medium rounded transition-colors flex items-center gap-2 ao-gradient-primary hover:brightness-110 text-white disabled:opacity-50 disabled:text-muted-foreground disabled:cursor-not-allowed"
            >
              <Eye className="w-4 h-4" />
              Preview HTML
            </button>

            <button
              onClick={() => handleUpdateTemplate(type, subject, htmlBody)}
              disabled={!isChanged || savingTemplate === type}
              className={`px-4 py-2 text-sm font-medium rounded transition-colors flex items-center gap-2 ${!isChanged || savingTemplate === type
                ? 'bg-gray-100 text-muted-foreground dark:bg-inputdark:text-muted-foreground cursor-not-allowed'
                : 'bg-primary hover:bg-primary/90 text-primary-foreground text-white'
                }`}
            >
              {savingTemplate === type ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  Save Template
                </>
              )}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// History Tab Component
function HistoryTab() {
  const { t } = useTranslation();
  const { addToast } = useToast();
  const [history, setHistory] = useState<EmailHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [viewingEmail, setViewingEmail] = useState<EmailHistoryItem | null>(null);
  const itemsPerPage = 20;

  useEffect(() => {
    fetchHistory();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage, statusFilter]);

  const fetchHistory = async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams({
        page: currentPage.toString(),
        limit: itemsPerPage.toString(),
        ...(statusFilter !== 'all' && { status: statusFilter }),
      });

      const data = await apiAdmin<EmailHistoryResponse>(`/api/email/history?${params}`);

      if (data.success) {
        setHistory(data.history);
        setTotalPages(data.pagination.totalPages);
      } else {
        console.error('[EmailHistory] API returned success: false', data);
      }
    } catch (error: unknown) {
      console.error('Failed to fetch email history:', error);
      addToast({ type: 'error', title: 'Error', description: (error instanceof Error ? error.message : String(error)) || 'Failed to fetch email history' });
    } finally {
      setLoading(false);
    }
  };

  const viewEmailBody = (email: EmailHistoryItem) => {
    setViewingEmail(email);
  };

  const filteredHistory = history.filter((item) => {
    if (!search) return true;
    const searchLower = search.toLowerCase();
    return (
      item.toEmail.toLowerCase().includes(searchLower) ||
      (item.toName && item.toName.toLowerCase().includes(searchLower)) ||
      item.subject.toLowerCase().includes(searchLower)
    );
  });

  return (
    <>
    <div className="space-y-4">
      {/* Filters */}
      <div className="ao-card p-4">
        <div className="flex flex-col sm:flex-row gap-4">
          {/* Search */}
          <div className="flex-1">
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground w-4 h-4" />
              <input
                type="text"
                placeholder="Search by email, name, or subject..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-10 pr-4 py-2 text-sm border border-border rounded-lg bg-card focus:ring-2 focus:ring-primary focus:border-transparent"
              />
            </div>
          </div>

          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="px-4 py-2 text-sm border border-border rounded-lg bg-card focus:ring-2 focus:ring-primary focus:border-transparent"
          >
            <option value="all">{t('settings.allStatusFilter')}</option>
            <option value="sent">{t('settings.sentFilter')}</option>
            <option value="failed">{t('settings.failedFilter')}</option>
          </select>

          {/* Refresh Button */}
          <button
            onClick={fetchHistory}
            disabled={loading}
            className="px-4 py-2 ao-gradient-primary text-white rounded-xl hover:bg-primary-dark transition-colors disabled:opacity-50 flex items-center gap-2 text-sm"
          >
            <Loader2 className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Email History Table */}
      <div className="ao-card overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
          </div>
        ) : filteredHistory.length === 0 ? (
          <div className="text-center py-12">
            <Mail className="w-12 h-12 text-muted-foreground mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">{t('settings.noEmailHistory')}</p>
          </div>
        ) : (
          <>
            {/* Mobile Card View */}
            <div className="block md:hidden space-y-3 p-4">
              {filteredHistory.map((email) => (
                <div key={email.id} className="ao-card p-3">
                  <div className="flex items-center justify-between mb-2 min-w-0">
                    {email.status === 'sent' ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-success/20 dark:bg-green-900/30 text-green-800 dark:text-success">
                        <CheckCircle2 className="w-3 h-3" />
                        Sent
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-destructive/20 dark:bg-red-900/30 text-red-800 dark:text-destructive">
                        <XCircle className="w-3 h-3" />
                        Failed
                      </span>
                    )}
                    <span className="text-xs text-muted-foreground">
                      {formatWIB(email.sentAt)}
                    </span>
                  </div>
                  <div className="space-y-1 text-sm">
                    <div>
                      <span className="text-muted-foreground text-xs">Recipient</span>
                      <p className="text-foreground font-medium truncate">{email.toEmail}</p>
                      {email.toName && (
                        <p className="text-muted-foreground text-xs">{email.toName}</p>
                      )}
                    </div>
                    <div>
                      <span className="text-muted-foreground text-xs">Subject</span>
                      <p className="text-foreground truncate">{email.subject}</p>
                    </div>
                  </div>
                  <div className="mt-2 pt-2 border-t border-border">
                    <button
                      onClick={() => viewEmailBody(email)}
                      className="text-primary hover:text-primary-dark font-medium text-xs"
                    >
                      View Details
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="ao-table w-full">
                <thead className="bg-muted border-b border-border">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground">
                      Date & Time
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground">
                      Recipient
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground">
                      Subject
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground">
                      Status
                    </th>
                    <th className="px-6 py-3 text-center text-xs font-semibold text-muted-foreground">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredHistory.map((email) => (
                    <tr key={email.id} className="hover:bg-muted/50/50">
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground">
                        {formatWIB(email.sentAt)}
                      </td>
                      <td className="px-6 py-4 text-sm">
                        <div className="font-medium text-foreground">{email.toEmail}</div>
                        {email.toName && (
                          <div className="text-muted-foreground">{email.toName}</div>
                        )}
                      </td>
                      <td className="px-6 py-4 text-sm text-foreground">
                        <div className="max-w-xs truncate">{email.subject}</div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        {email.status === 'sent' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-success/20 dark:bg-green-900/30 text-green-800 dark:text-success">
                            <CheckCircle2 className="w-3 h-3" />
                            Sent
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-destructive/20 dark:bg-red-900/30 text-red-800 dark:text-destructive">
                            <XCircle className="w-3 h-3" />
                            Failed
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-center">
                        <button
                          onClick={() => viewEmailBody(email)}
                          className="text-primary hover:text-primary-dark font-medium text-sm"
                        >
                          View Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="bg-muted px-6 py-4 border-t border-border">
              <Pagination
                page={currentPage}
                totalPages={totalPages}
                total={totalPages * 10}
                limit={10}
                onPageChange={setCurrentPage}
              />
            </div>
          </>
        )}
      </div>
    </div>

    {/* Email Detail Modal */}
    {viewingEmail && createPortal(
      <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm" onClick={() => setViewingEmail(null)}>
        <div className="bg-card border border-border rounded-lg max-w-[calc(100%-2rem)] sm:max-w-3xl w-full mx-4 max-h-[90vh] overflow-hidden flex flex-col" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between p-5 border-b border-border">
            <h2 className="text-lg font-bold text-foreground truncate pr-4">{viewingEmail.subject}</h2>
            <button onClick={() => setViewingEmail(null)} className="text-muted-foreground hover:text-foreground transition-colors" aria-label="إغلاق"><X className="w-5 h-5" /></button>
          </div>
          <div className="min-h-0 p-5 overflow-y-auto overscroll-contain flex-1 space-y-3 text-sm">
            <div className="flex gap-2"><span className="font-semibold text-gray-400 min-w-[60px]">To:</span><span className="text-gray-200">{viewingEmail.toEmail}{viewingEmail.toName && <span className="text-primary"> ({viewingEmail.toName})</span>}</span></div>
            <div className="flex gap-2"><span className="font-semibold text-gray-400 min-w-[60px]">Status:</span><span className={viewingEmail.status === 'sent' ? 'text-green-600 dark:text-green-400 font-medium' : 'text-red-600 dark:text-red-400 font-medium'}>{viewingEmail.status.toUpperCase()}</span></div>
            {viewingEmail.error && <div className="flex gap-2"><span className="font-semibold text-gray-400 min-w-[60px]">Error:</span><span className="text-red-600 dark:text-red-400">{viewingEmail.error}</span></div>}
            <div className="mt-4 pt-4 border-t border-gray-700">
              <div className="font-semibold text-gray-400 mb-2">Email Content:</div>
              <div className="max-h-96 overflow-y-auto bg-gray-800 border border-gray-700 p-4 rounded text-gray-200" dangerouslySetInnerHTML={{ __html: sanitizeHtml(viewingEmail.body) }} />
            </div>
          </div>
        </div>
      </div>,
      document.body
    )}
    </>
  );
}
