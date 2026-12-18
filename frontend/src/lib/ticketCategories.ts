/**
 * Standard ISP Ticket Categories Configuration
 * تصنيفات التذاكر القياسية لمزودي خدمة الإنترنت
 */

export const TICKET_CATEGORIES = [
  // Network & Connection Issues (Merah-Orange spectrum)
  {
    id: 'network-down',
    name: 'عطل في الشبكة',
    nameKey: 'network-down',
    description: 'انقطاع كامل للإنترنت وعدم وجود اتصال إطلاقًا',
    color: '#EF4444',
    priority: 'URGENT',
    slaHours: 4,
    group: 'network',
  },
  {
    id: 'slow-connection',
    name: 'بطء الإنترنت',
    nameKey: 'slow-connection',
    description: 'سرعة الإنترنت أقل من المعتاد أو وجود بطء وتقطّع',
    color: '#F59E0B',
    priority: 'HIGH',
    slaHours: 8,
    group: 'network',
  },
  {
    id: 'unstable',
    name: 'تقطّع الاتصال',
    nameKey: 'unstable',
    description: 'انقطاع متكرر وعودة الاتصال بشكل غير مستقر',
    color: '#F97316',
    priority: 'HIGH',
    slaHours: 8,
    group: 'network',
  },
  {
    id: 'high-latency',
    name: 'ارتفاع البنج / فقدان الحزم',
    nameKey: 'high-latency',
    description: 'ارتفاع زمن الاستجابة أو فقدان الحزم أثناء التصفح أو الألعاب',
    color: '#EC4899',
    priority: 'MEDIUM',
    slaHours: 12,
    group: 'network',
  },
  
  // Installation & Technical (Hijau-Biru spectrum)
  {
    id: 'new-installation',
    name: 'تركيب جديد',
    nameKey: 'new-installation',
    description: 'طلب تركيب خدمة الإنترنت لمشترك جديد',
    color: '#10B981',
    priority: 'MEDIUM',
    slaHours: 48,
    group: 'technical',
  },
  {
    id: 'reinstallation',
    name: 'إعادة تركيب',
    nameKey: 'reinstallation',
    description: 'إعادة التركيب بسبب الانتقال أو عطل فني',
    color: '#14B8A6',
    priority: 'MEDIUM',
    slaHours: 24,
    group: 'technical',
  },
  {
    id: 'relocation',
    name: 'نقل الموقع',
    nameKey: 'relocation',
    description: 'طلب نقل التوصيل إلى عنوان جديد',
    color: '#06B6D4',
    priority: 'MEDIUM',
    slaHours: 72,
    group: 'technical',
  },
  {
    id: 'equipment-issue',
    name: 'عطل جهاز',
    nameKey: 'equipment-issue',
    description: 'مشكلة أو عطل في الراوتر أو المودم',
    color: '#8B5CF6',
    priority: 'HIGH',
    slaHours: 12,
    group: 'technical',
  },
  
  // Billing & Account (Biru spectrum)
  {
    id: 'billing-issue',
    name: 'مشكلة في الفاتورة',
    nameKey: 'billing-issue',
    description: 'استفسار أو شكوى متعلقة بالفاتورة أو الرسوم',
    color: '#3B82F6',
    priority: 'MEDIUM',
    slaHours: 24,
    group: 'billing',
  },
  {
    id: 'payment-confirmation',
    name: 'تأكيد السداد',
    nameKey: 'payment-confirmation',
    description: 'تأكيد حوالة لم تُقيّد بعد في النظام',
    color: '#6366F1',
    priority: 'MEDIUM',
    slaHours: 12,
    group: 'billing',
  },
  {
    id: 'upgrade-package',
    name: 'ترقية الباقة',
    nameKey: 'upgrade-package',
    description: 'طلب رفع السرعة أو ترقية باقة الاشتراك',
    color: '#22C55E',
    priority: 'LOW',
    slaHours: 48,
    group: 'billing',
  },
  {
    id: 'downgrade-package',
    name: 'تخفيض الباقة',
    nameKey: 'downgrade-package',
    description: 'طلب خفض السرعة أو الانتقال لباقة أقل',
    color: '#84CC16',
    priority: 'LOW',
    slaHours: 48,
    group: 'billing',
  },
  {
    id: 'unsubscribe',
    name: 'إيقاف الاشتراك',
    nameKey: 'unsubscribe',
    description: 'طلب إيقاف أو إلغاء الاشتراك',
    color: '#64748B',
    priority: 'MEDIUM',
    slaHours: 72,
    group: 'billing',
  },
  
  // Service & Support (Cyan-Purple spectrum)
  {
    id: 'information',
    name: 'طلب معلومات',
    nameKey: 'information',
    description: 'استفسار عن الباقات أو التغطية أو العروض',
    color: '#0EA5E9',
    priority: 'LOW',
    slaHours: 24,
    group: 'support',
  },
  {
    id: 'complaint',
    name: 'شكوى خدمة',
    nameKey: 'complaint',
    description: 'شكوى تتعلق بجودة الخدمة أو الدعم الفني',
    color: '#DC2626',
    priority: 'HIGH',
    slaHours: 12,
    group: 'support',
  },
  {
    id: 'technician-visit',
    name: 'طلب زيارة فني',
    nameKey: 'technician-visit',
    description: 'طلب زيارة فني للفحص الميداني',
    color: '#7C3AED',
    priority: 'MEDIUM',
    slaHours: 24,
    group: 'support',
  },
  {
    id: 'password-reset',
    name: 'نسيت كلمة المرور',
    nameKey: 'password-reset',
    description: 'إعادة تعيين كلمة مرور الواي فاي أو حساب المشترك',
    color: '#F59E0B',
    priority: 'MEDIUM',
    slaHours: 4,
    group: 'support',
  },
  
  // Others (Grey spectrum)
  {
    id: 'feedback',
    name: 'اقتراحات وملاحظات',
    nameKey: 'feedback',
    description: 'ملاحظات واقتراحات لتحسين جودة الخدمة',
    color: '#059669',
    priority: 'LOW',
    slaHours: 72,
    group: 'support',
  },
  {
    id: 'other',
    name: 'أخرى',
    nameKey: 'other',
    description: 'تصنيف عام للمشكلات غير المدرجة أعلاه',
    color: '#6B7280',
    priority: 'MEDIUM',
    slaHours: 24,
    group: 'support',
  },
];

export const getCategoryByName = (name: string) => {
  return TICKET_CATEGORIES.find(cat => cat.name === name);
};

export const getCategoryById = (id: string) => {
  return TICKET_CATEGORIES.find(cat => cat.id === id);
};

export const getCategoryColor = (name: string) => {
  return getCategoryByName(name)?.color || '#6B7280';
};

export const getDefaultSLA = (category: string) => {
  return getCategoryByName(category)?.slaHours || 24;
};

export const getCategoryNames = () => {
  return TICKET_CATEGORIES.map(cat => cat.name);
};

export const getCategoriesByGroup = (group: string) => {
  return TICKET_CATEGORIES.filter(cat => cat.group === group);
};

export const getGroupStats = () => {
  const network = TICKET_CATEGORIES.filter(cat => cat.group === 'network').length;
  const technical = TICKET_CATEGORIES.filter(cat => cat.group === 'technical').length;
  const billing = TICKET_CATEGORIES.filter(cat => cat.group === 'billing').length;
  const support = TICKET_CATEGORIES.filter(cat => cat.group === 'support').length;
  
  return {
    network,
    technical,
    billing: billing + support, // Combine billing and support
    total: TICKET_CATEGORIES.length,
  };
};
