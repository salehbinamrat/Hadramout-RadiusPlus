import 'server-only';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { prisma } from '@/server/db/client';
import { categoryHealth, voucherCategoryFilter } from '@/server/finance/voucher-categories';
import { usableRadiusIPv4 } from '@/server/network/radius-endpoint';
import { publisherKeyReady } from './server-update-policy';
import { recoveryBootReady, supervisorFiles } from './update-readiness';
import { updateStorage } from './update-storage';
import { isIP } from 'node:net';

export async function voucherCategoryHealth() {
  return categoryHealth(await prisma.transactionCategory.findMany({ where: voucherCategoryFilter }));
}

// No checkout, network, service control, router credentials or customer fields.
export async function localUpdateChecks() {
  const [categories, routers] = await Promise.all([
    voucherCategoryHealth(),
    prisma.router.findMany({ where: {isActive:true,authMode:'radius'}, select:{name:true,nasname:true} }),
  ]);
  const seen = new Set<string>();
  const invalid = routers.filter(({nasname}) => {
    if (seen.has(nasname)) return true;
    seen.add(nasname);
    return isIP(nasname) === 6 ? /^(::1?$|ff)|%/i.test(nasname) : !usableRadiusIPv4(nasname);
  });
  const storage = updateStorage();
  return {
    checkedAt: new Date().toISOString(), categories,
    supervisor: supervisorFiles.every(p=>existsSync(p)), publisher: publisherKeyReady(), recovery: recoveryBootReady(),
    nasHelper: existsSync('/usr/local/sbin/hadramout-nas-sync'), tunnelHelper: existsSync('/usr/local/sbin/hadramout-tunnel'),
    nasCount: routers.length, invalidCount: invalid.length, invalidRouters: invalid.slice(0,20).map(r=>r.name),
    freeMiB: storage?.appMiB ?? null, backupMiB: storage?.backupMiB ?? null,
  };
}

export async function repairCategories(actor: string, expected: string[]) {
  return prisma.$transaction(async tx => {
    const admin = await tx.adminUser.findUnique({where:{id:actor},select:{role:true,isActive:true,username:true}});
    if (!admin?.isActive || admin.role !== 'SUPER_ADMIN') return false;
    const state = categoryHealth(await tx.transactionCategory.findMany({where:voucherCategoryFilter}));
    const missing = state.filter(c=>c.state==='missing');
    if (!missing.length || state.some(c=>c.state==='conflict') ||
        missing.length!==expected.length || !missing.every(c=>expected.includes(c.id))) return false;
    await tx.transactionCategory.createMany({data:missing.map(({id,name,type})=>({id,name,type}))});
    await tx.activityLog.create({data:{
      id:randomUUID(), userId:actor, userRole:admin.role, username:admin.username, module:'system',
      action:'REPAIR_VOUCHER_CATEGORIES',description:'استعادة فئات محاسبة الكروت الناقصة',
      metadata:JSON.stringify({categories:missing.map(c=>c.id)}),
    }});
    return true;
  }, {isolationLevel:'Serializable'});
}
