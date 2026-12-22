const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

test('only active super admins restore the reviewed missing categories once and atomically', async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/phase_radsql');
  const { prisma:db } = require('@/server/db/client');
  const { repairCategories, localUpdateChecks, voucherCategoryHealth } = require('@/server/update-tools');
  const actor = randomUUID();
  const ids = ['cat-income-hotspot','cat-expense-komisi'];
  try {
    const { categories } = await localUpdateChecks();
    assert.deepEqual(categories.filter(c=>c.state==='missing').map(c=>c.id), ids);
    await db.adminUser.create({data:{id:actor,username:actor,name:actor,role:'SUPER_ADMIN',password:'lab-invalid',isActive:false}});
    assert.equal(await repairCategories(actor,ids),false);
    await db.adminUser.update({where:{id:actor},data:{isActive:true}});
    assert.equal(await repairCategories(actor,ids.slice(0,1)),false);
    await db.transactionCategory.create({data:{id:actor,name:categories[0].name,type:'EXPENSE'}});
    assert.equal(await repairCategories(actor,ids),false);
    assert.equal((await voucherCategoryHealth())[0].state,'conflict');
    await db.transactionCategory.delete({where:{id:actor}});
    assert.equal(await repairCategories(actor,ids),true);
    assert.equal(await repairCategories(actor,ids),false);
    assert.deepEqual((await voucherCategoryHealth()).map(c=>c.state),['ready','ready']);
    assert.equal(await db.activityLog.count({where:{userId:actor,action:'REPAIR_VOUCHER_CATEGORIES'}}),1);
  } finally { await db.$disconnect(); }
});
