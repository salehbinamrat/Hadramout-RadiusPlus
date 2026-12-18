import { PrismaClient, type Prisma } from '@prisma/client';

import { syncIsolationTemplateDefaults } from './isolation-template-defaults';

const prisma = new PrismaClient();

export async function seedIsolationTemplates(tx: Prisma.TransactionClient = prisma) {
  console.log('🌱 Seeding isolation templates...');

  // Create or upgrade the built-in templates (admin-edited ones are kept).
  await syncIsolationTemplateDefaults(tx);

  // A missing channel must never replace a custom choice for another channel.
  for (const [field, id] of [
    ['isolationWhatsappTemplateId', 'isolation-wa-default'],
    ['isolationEmailTemplateId', 'isolation-email-default'],
    ['isolationHtmlTemplateId', 'isolation-html-default'],
  ] as const) {
    await tx.company.updateMany({ where: { [field]: null }, data: { [field]: id } });
  }

  console.log('✅ Isolation templates seeded successfully!');
}

// Run if called directly
if (require.main === module) {
  seedIsolationTemplates()
    .catch((e) => {
      console.error('❌ Error seeding isolation templates:', e);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
