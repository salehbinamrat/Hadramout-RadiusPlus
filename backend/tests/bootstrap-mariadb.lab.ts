// Opt-in integration test. Only a newly migrated, disposable local schema is valid.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { seedAll } from '../prisma/seeds/seed-all';
import { PERMISSIONS, ROLE_TEMPLATES } from '../prisma/seeds/permissions';
import { whatsappTemplates } from '../prisma/seeds/whatsapp-templates';

const db = new PrismaClient();
async function run() {
  assert.equal(process.env.RADIUSPLUS_SEED_LAB, '1');
  const url = new URL(process.env.DATABASE_URL ?? '');
  assert.ok(url.protocol === 'mysql:' && url.hostname === '127.0.0.1' &&
    url.pathname === '/hadramout_schema_lab' && !url.search && !url.hash, 'Expected disposable loopback schema');
  const counts = () => Promise.all([
    db.adminUser.count(), db.permission.count(), db.rolePermission.count(),
    db.transactionCategory.count(), db.company.count(), db.radgroupreply.count(),
    db.whatsapp_templates.count(), db.ticketCategory.count(), db.pppoeUser.count(),
  ]);
  const empty = await counts();
  assert.ok(empty.every(n => n === 0), 'The lab must start empty');
  delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
  await assert.rejects(seedAll(), /ADMIN_BOOTSTRAP_PASSWORD/);
  assert.deepEqual(await counts(), empty);

  // Cause a real unique constraint conflict near the end of setup.
  process.env.ADMIN_BOOTSTRAP_PASSWORD = randomBytes(24).toString('hex');
  const collision = await db.whatsapp_templates.create({data: {
    id: whatsappTemplates[0].id, type: 'lab-only-conflict', name: 'fixture', message: 'fixture',
  }});
  await assert.rejects(seedAll(), (e: {code?: string}) => e.code === 'P2002');
  await db.whatsapp_templates.delete({where: {id: collision.id}});
  assert.deepEqual(await counts(), empty, 'Partial data survived a failed setup');

  await seedAll();
  const admin = await db.adminUser.findFirstOrThrow({where: { role: 'SUPER_ADMIN', isActive: true }});
  assert.ok(await bcrypt.compare(process.env.ADMIN_BOOTSTRAP_PASSWORD, admin.password));
  delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
  assert.equal(await db.adminUser.count(), 1);
  assert.equal(await db.permission.count(), PERMISSIONS.length);
  assert.equal(await db.rolePermission.count(), Object.values(ROLE_TEMPLATES).flat().length);
  assert.equal(await db.radgroupreply.count({where: {groupname: 'isolir'}}), 4);
  assert.equal(await db.pppoeUser.count(), 0);
  assert.equal((await db.company.findFirstOrThrow()).phone, '');

  // Deliberate changes to this disposable fixture must survive a retry.
  const link = await db.rolePermission.findFirstOrThrow({where: {role: 'VIEWER'}});
  await db.rolePermission.delete({where: {id: link.id}});
  const template = await db.whatsapp_templates.update({
    where: {type: 'invoice-created'}, data: {message: 'نص مخصص للمختبر', isActive: false},
  });
  const previous = await counts();
  await seedAll();
  assert.deepEqual(await counts(), previous);
  assert.deepEqual(await db.adminUser.findUnique({where: {id:admin.id}}), admin);
  assert.deepEqual(await db.whatsapp_templates.findUnique({where: {id:template.id}}), template);
  assert.equal(await db.rolePermission.findFirst({where:{role:link.role, permissionId:link.permissionId}}), null);
  // An operator may have deliberately disabled the last administrator.
  await db.adminUser.update({where: {id:admin.id}, data: {isActive:false}});
  process.env.ADMIN_BOOTSTRAP_PASSWORD = randomBytes(24).toString('hex');
  await assert.rejects(seedAll(), /لا يوجد مدير رئيسي نشط/);
  assert.deepEqual(await counts(), previous);
  assert.equal(await db.adminUser.count({where:{isActive:true}}), 0);
  console.log('PASS bootstrap: empty, rollback, administrator, permissions, customizations and retry');
}

run().catch((error) => {
  console.error('Bootstrap lab failed',error.code ?? error.name);
  process.exitCode = 1;
}).finally(() => db.$disconnect());
