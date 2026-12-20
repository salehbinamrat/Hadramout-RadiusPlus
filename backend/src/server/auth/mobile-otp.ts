import { prisma } from '@/server/db/client';
import { nowWIB } from '@/lib/timezone';
import { createMobileOtp, otpDigest, otpOwner, phoneLookup, registeredInternationalPhone } from '@/lib/mobile-auth';
import { sendOtpMessage } from '@/server/services/notifications/whatsapp-templates.service';
import { nanoid } from 'nanoid';
export type OtpRole = 'customer'|'agent';
export async function findOtpAccount(role: OtpRole, input: string) {
  const phone = registeredInternationalPhone(input); if (!phone) return null;
  const where = { phone: { in: phoneLookup(input) } };
  if (role === 'agent') {
    const accounts = await prisma.agent.findMany({ where, select:{id:true,phone:true,name:true,email:true,isActive:true,sessionVersion:true},take:2 });
    return accounts.length === 1 && registeredInternationalPhone(accounts[0].phone) === phone && accounts[0].isActive ? { account: accounts[0], phone } : null;
  }
  const accounts = await prisma.pppoeUser.findMany({where,select:{id:true,username:true,name:true,phone:true,email:true,customerId:true,status:true,expiredAt:true,profile:{select:{name:true,downloadSpeed:true,uploadSpeed:true}}},take:2});
  return accounts.length === 1 && registeredInternationalPhone(accounts[0].phone) === phone && !['blocked','disabled','stop','stopped'].includes(accounts[0].status.toLowerCase()) ? {account:accounts[0],phone} : null;
}
// Bind the agent OTP to both the password step and the revocation counter.
// Customer challenges keep their existing owner and digest format.
type PasswordStep = { id: string; sessionVersion: number; challengeId: string };
export async function beginMobileOtp(role: OtpRole, input: string, proof?: PasswordStep) {
  const settings = await prisma.whatsapp_reminder_settings.findFirst();
  if (settings?.otpEnabled !== true) return {status:403 as const, error:'خدمة التحقق غير مهيأة. راجع المسؤول.'};
  const found = await findOtpAccount(role,input); if (!found) return {status:401 as const,error:'الحساب غير متاح أو رقم الهاتف غير مسجل بصيغته الدولية.'};
  const {account,phone} = found;
  const owner = otpOwner(role,account.id);
  let scope = owner;
  if (role === 'agent') {
    if (!proof || !('sessionVersion' in account) || proof.id !== account.id ||
        proof.sessionVersion !== account.sessionVersion || !/^[a-f0-9]{64}$/.test(proof.challengeId)) {
      return {status:401 as const,error:'أعد تسجيل الدخول.'};
    }
    scope = `${owner}:${proof.sessionVersion}:${proof.challengeId}`;
  }
  const code = createMobileOtp(); const digest = otpDigest(scope,phone,code);
  const expiry = Math.max(1,Math.min(10,settings.otpExpiry || 5));
  const challenge = await prisma.$transaction(async tx => {
    const count = await tx.customerSession.count({where:{phone,createdAt:{gte:new Date(nowWIB().getTime()-15*60000)}}});
    if(count>=3) return null;
    // Only the newest outstanding challenge for this role/account is usable.
    await tx.customerSession.updateMany({where:{userId:owner,verified:false},data:{otpCode:null,otpExpiry:null}});
    return tx.customerSession.create({data:{userId:owner,phone,otpCode:`${digest}:5`,otpExpiry:new Date(Date.now()+expiry*60000),verified:false}});
  },{isolationLevel:'Serializable'});
  if (!challenge) return {status:429 as const,error:'طلبات كثيرة. حاول بعد 15 دقيقة.'};
  try { await sendOtpMessage({phone,otpCode:code,expiryMinutes:expiry}); }
  catch { await prisma.customerSession.updateMany({where:{id:challenge.id,verified:false},data:{otpCode:null,otpExpiry:null}}); return {status:503 as const,error:'تعذر إرسال رمز التحقق.'}; }
  return {status:200 as const,phone,expiresIn:expiry};
}
export async function consumeMobileOtp(role: OtpRole, input: string, code: string, challengeId?: string) {
  const settings = await prisma.whatsapp_reminder_settings.findFirst(); if(settings?.otpEnabled!==true) return null;
  const found = await findOtpAccount(role,input); if(!found) return null;
  const {account,phone}=found; const owner=otpOwner(role,account.id);
  let scope = owner;
  if (role === 'agent') {
    if (!challengeId || !/^[a-f0-9]{64}$/.test(challengeId) || !('sessionVersion' in account)) return null;
    scope = `${owner}:${account.sessionVersion}:${challengeId}`;
  }
  const digest=otpDigest(scope,phone,code);
  const now=new Date(); const token=role==='customer'?nanoid(64):null; const expiresAt=new Date(now.getTime()+7*86400000);
  // Reserve one of five attempts before checking the code. CAS prevents parallel requests
  // from testing unlimited guesses; account scope and expiry are verified on every claim.
  for (let retry=0; retry<6; retry++) {
    const challenge=await prisma.customerSession.findFirst({where:{userId:owner,phone,verified:false,otpExpiry:{gt:new Date()},otpCode:{not:null}},orderBy:{createdAt:'desc'},select:{id:true,otpCode:true}});
    if(!challenge?.otpCode) return null;
    const match=/^([a-f0-9]{64}):([1-5])$/.exec(challenge.otpCode); if(!match) return null;
    const [,stored,remaining]=match;
    const reserved=await prisma.customerSession.updateMany({where:{id:challenge.id,userId:owner,verified:false,otpExpiry:{gt:new Date()},otpCode:challenge.otpCode},data:{otpCode:`${stored}:${Number(remaining)-1}`}});
    if(reserved.count!==1) continue;
    if(stored!==digest) return null;
    const claimed=await prisma.customerSession.updateMany({where:{id:challenge.id,userId:owner,phone,otpCode:{startsWith:`${digest}:`},verified:false,otpExpiry:{gt:new Date()}},data:{userId:role==='customer'?account.id:owner,verified:true,otpCode:null,otpExpiry:null,token,expiresAt}});
    return claimed.count===1?{account,token,expiresAt}:null;
  }
  return null;
}
