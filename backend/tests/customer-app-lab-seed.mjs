import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.DATABASE_URL,'mysql://fixture:fixture@127.0.0.1:3306/hadramout_customer_lab');
const prisma=new PrismaClient();
try{
 await prisma.whatsapp_reminder_settings.create({data:{id:'ci-customer-settings',enabled:false,otpEnabled:false,reminderDays:'[]'}});
 await prisma.pppoeProfile.create({data:{id:'ci-customer-profile',name:'CI Synthetic Plan',price:250,downloadSpeed:10,uploadSpeed:5,groupName:'ci-customer'}});
 await prisma.pppoeUser.create({data:{id:'ci-customer-user',username:'ci-customer-user',customerId:'9'.repeat(8),password:'fixture-only',name:'CI Synthetic Customer',phone:'',status:'active',profileId:'ci-customer-profile',subscriptionType:'PREPAID',expiredAt:new Date(Date.now()+7*86400000)}});
 await prisma.invoice.create({data:{id:'ci-customer-invoice',invoiceNumber:'CI-CUSTOMER-INVOICE',userId:'ci-customer-user',amount:250,status:'PENDING',dueDate:new Date(Date.now()+3*86400000)}});
 console.log('Seeded isolated synthetic customer and invoice. No payment or notification operations.');
}finally{await prisma.$disconnect();}
