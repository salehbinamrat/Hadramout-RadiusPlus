import { PrismaClient, type Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { installPermissionDefaults } from './permissions';
import { seedParameterDisplayConfig } from './parameter-display-config';
import { createInvoiceTemplates } from './create-invoice-templates';
import { seedInvoiceOverdueTemplates } from './create-invoice-overdue-templates';
import { seedIsolationTemplates } from './isolation-templates';
import { seedEmailTemplates } from './email-templates';
import { seedWhatsAppTemplates } from './whatsapp-templates';
import { seedManualExtensionTemplates } from './manual-extension-templates';
import { seedTicketCategories } from './ticket-categories';

const prisma = new PrismaClient();

/**
 * Initialize a fresh database or add missing defaults without resetting custom data.
 * Run from the workspace root with pnpm db:seed
 */

// =============================================
// TRANSACTION CATEGORIES
// =============================================
const transactionCategories = [
  // INCOME
  { id: 'cat-income-pppoe', name: 'مدفوعات PPPoE', type: 'INCOME', description: 'إيرادات اشتراكات PPPoE الشهرية' },
  { id: 'cat-income-hotspot', name: 'مدفوعات الهوتسبوت', type: 'INCOME', description: 'إيرادات مبيعات كروت الهوتسبوت' },
  { id: 'cat-income-instalasi', name: 'رسوم التركيب', type: 'INCOME', description: 'إيرادات رسوم تركيب المشتركين الجدد' },
  { id: 'cat-income-lainnya', name: 'إيرادات أخرى', type: 'INCOME', description: 'إيرادات من مصادر أخرى' },
  // EXPENSE
  { id: 'cat-expense-bandwidth', name: 'سعة الإنترنت والخطوط', type: 'EXPENSE', description: 'تكاليف سعة الإنترنت والربط الخارجي' },
  { id: 'cat-expense-gaji', name: 'رواتب الموظفين', type: 'EXPENSE', description: 'رواتب وأجور الموظفين' },
  { id: 'cat-expense-listrik', name: 'الكهرباء', type: 'EXPENSE', description: 'فواتير الكهرباء والتشغيل' },
  { id: 'cat-expense-maintenance', name: 'الصيانة والإصلاح', type: 'EXPENSE', description: 'تكاليف صيانة وإصلاح المعدات' },
  { id: 'cat-expense-hardware', name: 'المعدات والأجهزة', type: 'EXPENSE', description: 'شراء معدات وأجهزة الشبكة' },
  { id: 'cat-expense-sewa', name: 'إيجار المقر', type: 'EXPENSE', description: 'إيجار المكتب أو مقر التشغيل' },
  { id: 'cat-expense-komisi', name: 'عمولات الوكلاء', type: 'EXPENSE', description: 'عمولات وكلاء بيع الكروت' },
  { id: 'cat-expense-marketing', name: 'التسويق والإعلان', type: 'EXPENSE', description: 'مصاريف التسويق والإعلانات والعروض' },
  { id: 'cat-expense-lainnya', name: 'مصاريف تشغيلية أخرى', type: 'EXPENSE', description: 'مصاريف تشغيلية متنوعة' },
];

// =============================================
// HOTSPOT PROFILES (Sample)
// =============================================
// Hotspot profiles are not seeded by default.
// Admins can create their own profiles via the admin panel.

// =============================================
// ADMIN USER (Default Super Admin)
// =============================================
const adminUser = {
  id: 'admin-superadmin',
  username: 'superadmin',
  email: 'admin@example.com',
  name: 'المدير الرئيسي',
  role: 'SUPER_ADMIN' as const,
  isActive: true,
};

// =============================================
// PERMISSIONS - Using imported from permissions.ts
// =============================================
// Permissions are imported from './permissions' for consistency

// =============================================
// MAIN SEED FUNCTION
// =============================================
async function ensureCompany(tx: Prisma.TransactionClient) {
  const existing = await tx.company.findFirst({select: {id: true, isolationRateLimit: true}});
  if (existing) return existing;
  return tx.company.create({
    data: {
      id: crypto.randomUUID(), name: 'حضرموت راديوس', address: '', phone: '', email: '',
      timezone: 'Asia/Aden', baseUrl: process.env.NEXT_PUBLIC_APP_URL || '',
      poweredBy: 'حضرموت راديوس', invoiceGenerateDays: 7, gracePeriodDays: 0,
      isolationEnabled: true, isolationIpPool: '192.168.200.0/24', isolationRateLimit: '64k/64k',
      isolationAllowDns: true, isolationAllowPayment: true, isolationNotifyWhatsapp: true,
      isolationNotifyEmail: false, bankAccounts: [],
    },
    select: {id: true, isolationRateLimit: true},
  });
}

export async function seedAll(forceTemplates = false) {
  // Hash outside the transaction. Do not create an account over an existing
  // installation whose administrators have been deliberately disabled.
  const activeAdmin = await prisma.adminUser.findFirst({
    where: { role: 'SUPER_ADMIN', isActive: true }, select: { id: true },
  });
  let hash: string | undefined;
  if (!activeAdmin) {
    if (await prisma.adminUser.count() !== 0) {
      throw new Error('لا يوجد مدير رئيسي نشط. راجع الحسابات القائمة قبل إعادة التهيئة.');
    }
    const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
    if (!password || password.trim().length < 12 || Buffer.byteLength(password) > 72) {
      throw new Error('ADMIN_BOOTSTRAP_PASSWORD مطلوب عند الإنشاء الأول، من 12 حرفًا إلى 72 بايت.');
    }
    hash = await bcrypt.hash(password, 12);
  }

  await prisma.$transaction(async tx => {
    await tx.transactionCategory.createMany({
      data: transactionCategories.map(c => ({ ...c, type: c.type as 'INCOME' | 'EXPENSE' })),
      skipDuplicates: true,
    });
    await installPermissionDefaults(tx, Boolean(hash));
    if (hash) await tx.adminUser.create({data: {...adminUser, password: hash}});
    const company = await ensureCompany(tx);
    if (await tx.radgroupreply.count({where: {groupname: 'isolir'}}) === 0) {
      const attrs = [
        ['Mikrotik-Group', 'isolir'],
        ['Mikrotik-Rate-Limit', company.isolationRateLimit || '64k/64k'],
        ['Session-Timeout', '86400'],
        ['Framed-Pool', 'pool-isolir'],
      ];
      await tx.radgroupreply.createMany({
        data: attrs.map(([attribute, value]) => ({ groupname: 'isolir', attribute, op: ':=', value })),
      });
    }
    await seedWhatsAppTemplates(forceTemplates, tx);
    await seedParameterDisplayConfig(tx);
    await createInvoiceTemplates(forceTemplates, tx);
    await seedInvoiceOverdueTemplates(forceTemplates, tx);
    await seedIsolationTemplates(tx);
    await seedEmailTemplates(forceTemplates, tx);
    await seedManualExtensionTemplates(forceTemplates, tx);
    await seedTicketCategories(tx);
  }, {timeout: 60_000, isolationLevel: 'Serializable'});

  console.log('اكتملت تهيئة قاعدة البيانات وتحقق حساب المدير.');
}

if (require.main === module) {
  seedAll(process.argv.includes('--force-templates'))
    .catch((error: unknown) => {
      console.error('تعذّرت التهيئة', error instanceof Error ? error.message : 'خطأ غير متوقع');
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
