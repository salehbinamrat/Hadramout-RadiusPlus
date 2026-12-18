import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

export async function seedTicketCategories() {
  console.log('🎫 Seeding ticket categories...');

  const categories = [
    // Network & Connection Issues (Merah-Orange spectrum)
    {
      id: 'network-down',
      name: 'انقطاع الشبكة',
      description: 'انقطاع كامل للإنترنت وعدم وجود اتصال نهائيًا',
      color: '#EF4444',
      isActive: true,
    },
    {
      id: 'slow-connection',
      name: 'بطء الإنترنت',
      description: 'سرعة الإنترنت أقل من المعتاد أو وجود بطء وتقطيع',
      color: '#F59E0B',
      isActive: true,
    },
    {
      id: 'unstable',
      name: 'تقطع الاتصال',
      description: 'الاتصال ينقطع ويعود بشكل متكرر وغير مستقر',
      color: '#F97316',
      isActive: true,
    },
    {
      id: 'high-latency',
      name: 'ارتفاع البنج / فقدان الحزم',
      description: 'تأخر مرتفع في الاستجابة أو فقدان حزم أثناء التصفح والألعاب',
      color: '#EC4899',
      isActive: true,
    },
    
    // Installation & Technical (Hijau-Biru spectrum)
    {
      id: 'new-installation',
      name: 'تركيب جديد',
      description: 'طلب تركيب خدمة الإنترنت لمشترك جديد',
      color: '#10B981',
      isActive: true,
    },
    {
      id: 'reinstallation',
      name: 'إعادة تركيب',
      description: 'إعادة تركيب الخدمة بسبب الانتقال أو مشكلة فنية',
      color: '#14B8A6',
      isActive: true,
    },
    {
      id: 'relocation',
      name: 'نقل الموقع',
      description: 'طلب نقل نقطة التركيب إلى عنوان جديد',
      color: '#06B6D4',
      isActive: true,
    },
    {
      id: 'equipment-issue',
      name: 'مشكلة في الجهاز',
      description: 'عطل أو مشكلة في الراوتر أو المودم أو جهاز ONT',
      color: '#8B5CF6',
      isActive: true,
    },
    
    // Billing & Account (Biru spectrum)
    {
      id: 'billing-issue',
      name: 'مشكلة في الفاتورة',
      description: 'استفسار أو شكوى متعلقة بالفواتير والمستحقات',
      color: '#3B82F6',
      isActive: true,
    },
    {
      id: 'payment-confirmation',
      name: 'تأكيد الدفع',
      description: 'تأكيد حوالة مالية لم تُسجل في النظام بعد',
      color: '#6366F1',
      isActive: true,
    },
    {
      id: 'upgrade-package',
      name: 'ترقية الباقة',
      description: 'طلب رفع السرعة أو ترقية باقة الاشتراك',
      color: '#22C55E',
      isActive: true,
    },
    {
      id: 'downgrade-package',
      name: 'تخفيض الباقة',
      description: 'طلب خفض السرعة أو الانتقال لباقة أقل',
      color: '#84CC16',
      isActive: true,
    },
    {
      id: 'unsubscribe',
      name: 'إلغاء الاشتراك',
      description: 'طلب إيقاف أو إنهاء الاشتراك',
      color: '#64748B',
      isActive: true,
    },
    
    // Service & Support (Cyan-Purple spectrum)
    {
      id: 'information',
      name: 'طلب معلومات',
      description: 'استفسار عن الباقات ومناطق التغطية والعروض',
      color: '#0EA5E9',
      isActive: true,
    },
    {
      id: 'complaint',
      name: 'شكوى خدمة',
      description: 'شكوى حول جودة الخدمة أو الدعم الفني',
      color: '#DC2626',
      isActive: true,
    },
    {
      id: 'technician-visit',
      name: 'طلب زيارة فني',
      description: 'طلب زيارة فني للفحص الميداني',
      color: '#7C3AED',
      isActive: true,
    },
    {
      id: 'password-reset',
      name: 'استعادة كلمة المرور',
      description: 'إعادة تعيين كلمة مرور الواي فاي أو حساب المشترك',
      color: '#F59E0B',
      isActive: true,
    },
    
    // Others (Grey spectrum)
    {
      id: 'feedback',
      name: 'مقترحات وملاحظات',
      description: 'ملاحظات أو مقترحات لتحسين جودة الخدمة',
      color: '#059669',
      isActive: true,
    },
    {
      id: 'other',
      name: 'أخرى',
      description: 'تصنيف عام لأي طلبات غير مدرجة أعلاه',
      color: '#6B7280',
      isActive: true,
    },
  ];

  let created = 0;
  let skipped = 0;

  for (const category of categories) {
    try {
      await prisma.ticketCategory.upsert({
        where: { id: category.id },
        update: category,
        create: category,
      });
      created++;
    } catch (error) {
      console.error(`Failed to seed category ${category.id}:`, error);
      skipped++;
    }
  }

  console.log(`✅ Ticket categories seeded: ${created} created/updated, ${skipped} skipped`);
}

// Run if called directly
if (require.main === module) {
  seedTicketCategories()
    .then(() => {
      console.log('✅ Seed completed');
      process.exit(0);
    })
    .catch((error) => {
      console.error('❌ Seed failed:', error);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
