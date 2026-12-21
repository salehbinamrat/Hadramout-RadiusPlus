import { lstatSync,readFileSync } from 'node:fs';
import { createHash,createPublicKey,verify } from 'node:crypto';

export const SERVER_REPOSITORY = 'salehbinamrat/Hadramout-RadiusPlus';
export const SERVER_ORIGIN = 'https://github.com/' + SERVER_REPOSITORY + '.git';
export const APPROVAL_TAG = 'server-approved';
export const MANIFEST_NAME = 'hadramout-server-update.json';
export const FULL_SHA = /^[a-f0-9]{40}$/;
export const SHA256 = /^[a-f0-9]{64}$/;
export interface ServerApproval {
  repository: string; branch: 'main'; commit: string; tree: string; archiveSha256: string;
  schemaPolicy: 'unchanged' | 'airmax-24-to-25'; labAccepted: true;
}
export function parseServerApproval(value: unknown): ServerApproval | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v.repository !== SERVER_REPOSITORY || v.branch !== 'main' ||
      typeof v.commit !== 'string' || !FULL_SHA.test(v.commit) ||
      typeof v.tree !== 'string' || !FULL_SHA.test(v.tree) ||
      typeof v.archiveSha256 !== 'string' || !SHA256.test(v.archiveSha256) ||
      (v.schemaPolicy !== 'unchanged' && v.schemaPolicy !== 'airmax-24-to-25') || v.labAccepted !== true) return null;
  return { repository: SERVER_REPOSITORY, branch: 'main', commit: v.commit, tree: v.tree,
    archiveSha256: v.archiveSha256, schemaPolicy: v.schemaPolicy, labAccepted: true };
}
const assetUrl = 'https://github.com/' + SERVER_REPOSITORY + '/releases/download/' + APPROVAL_TAG + '/' + MANIFEST_NAME;
export function verifyApprovalAsset(metadata: unknown, bytes: Uint8Array): ServerApproval | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const a = metadata as Record<string, unknown>;
  if (a.name !== MANIFEST_NAME || a.browser_download_url !== assetUrl ||
      a.size !== bytes.length || bytes.length < 1 || bytes.length > 16384 ||
      a.digest !== 'sha256:' + createHash('sha256').update(bytes).digest('hex')) return null;
  try { return parseServerApproval(JSON.parse(new TextDecoder().decode(bytes))); } catch { return null; }
}

export interface SignedRelease extends ServerApproval {
  fromVersion:string; version:string; platform:string; archiveSize:number;
  keyId:string; expiresAt:string; notes:string; signature:string;
}
const releaseKeys = ['repository','branch','commit','tree','archiveSha256','archiveSize','fromVersion',
  'version','platform','schemaPolicy','labAccepted','expiresAt','notes','keyId'] as const;

export function releaseMessage(value: Omit<SignedRelease,'signature'>): Buffer {
  return Buffer.from('hadramout-server-update/v2\n'+JSON.stringify(releaseKeys.map(k=>value[k])),'utf8');
}
export function isUpgrade(current: string, target: string): boolean {
  const grammar = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
  if(!grammar.test(current)||!grammar.test(target))return false;
  const a=current.split('.').map(Number), b=target.split('.').map(Number);
  for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]<b[i];
  return false;
}
export function verifySignedRelease(raw:unknown, trustedPem:string, now=Date.now()):SignedRelease|null {
  try {
    if(!parseServerApproval(raw))return null;
    const v=raw as SignedRelease;
    if(Object.keys(v).length!==releaseKeys.length+1 || !releaseKeys.every(k=>Object.hasOwn(v,k)) ||
        typeof v.fromVersion!=='string'||typeof v.version!=='string'||!isUpgrade(v.fromVersion,v.version)||
        v.platform!==process.platform+'-'+process.arch || !Number.isSafeInteger(v.archiveSize) ||
        v.archiveSize<1||v.archiveSize>256*1024*1024 ||
        typeof v.notes!=='string'||!v.notes.trim()||v.notes.length>2000||
        typeof v.keyId!=='string'||!/^[a-z0-9-]{1,40}$/.test(v.keyId)||
        typeof v.expiresAt!=='string'||new Date(v.expiresAt).toISOString()!==v.expiresAt||
        Date.parse(v.expiresAt)<=now || typeof v.signature!=='string')return null;
    const signature=Buffer.from(v.signature,'base64');
    const key=createPublicKey(trustedPem);
    if(key.asymmetricKeyType!=='ed25519'||signature.length!==64||signature.toString('base64')!==v.signature||
        !verify(null,releaseMessage(v),key,signature))return null;
    return v;
  } catch { return null; }
}
// Trust material is provisioned independently of the repository and of the update asset.
function publisherKey():string {
  const dir='/etc/hadramout-update', file=dir+'/publisher.pem';
  for (const p of [dir,file]) {
    const s=lstatSync(p);
    if(s.uid!==0||(s.mode&0o022)!==0||(p===dir?!s.isDirectory():!s.isFile()||s.size>4096))
      throw new Error('INVALID_TRUST_STORE');
  }
  return readFileSync(file,'utf8');
}
export function publisherKeyReady(): boolean {
  try {
    const pem = publisherKey().trim();
    return pem.startsWith('-----BEGIN PUBLIC KEY-----') && pem.endsWith('-----END PUBLIC KEY-----') &&
      createPublicKey(pem).asymmetricKeyType === 'ed25519';
  } catch { return false; }
}
// Input from git ls-tree -rz. A submodule, link, configuration override or ambiguous
// filename must be rejected before the first checkout, not after scripts have run.
export function safeReleaseTree(list:string):boolean {
  if(!list.endsWith('\0')||list.length>16*1024*1024)return false;
  const entries=list.slice(0,-1).split('\0');
  return entries.length<=50000 && entries.every(line=>{
    const m=/^100(?:644|755) blob [a-f0-9]{40}\t([^\x00-\x1f\\]+)$/u.exec(line);
    return !!m && m[1].split('/').every(p=>!!p && p!=='.' && p!=='..' &&
      p.toLowerCase()!=='.git' && (!/^\.env($|\.)/i.test(p)||p.endsWith('.example')));
  });
}

export async function fetchServerApproval(): Promise<SignedRelease | null> {
  try {
    const res = await fetch('https://api.github.com/repos/' + SERVER_REPOSITORY + '/releases/tags/' + APPROVAL_TAG,
      { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000), headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) return null;
    const release = await res.json();
    if (release.tag_name !== APPROVAL_TAG || release.target_commitish !== 'main' ||
        release.draft !== false || release.prerelease !== false || !release.published_at || !Array.isArray(release.assets)) return null;
    const assets = release.assets.filter((a: any) => a?.name === MANIFEST_NAME);
    if (assets.length !== 1) return null;
    const a = assets[0];
    if (a.browser_download_url !== assetUrl || !Number.isSafeInteger(a.size) || a.size < 1 || a.size > 16384 ||
        typeof a.digest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(a.digest)) return null;
    const file = await fetch(assetUrl, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!file.ok || !file.url.startsWith('https:')) return null;
    const reader = file.body?.getReader();
    if (!reader) return null;
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > a.size) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const bytes=Buffer.concat(chunks);
    if(!verifyApprovalAsset(a,bytes))return null;
    return verifySignedRelease(JSON.parse(bytes.toString('utf8')),publisherKey());
  } catch { return null; }
}
export function matchesApproval(a: ServerApproval | null, commit: unknown, digest: unknown): boolean {
  return !!a && a.commit === commit && a.archiveSha256 === digest;
}
export function verifyApprovedHistory(git: (args: string[]) => string, local: string, main: string, a: ServerApproval): boolean {
  if (!FULL_SHA.test(local) || !FULL_SHA.test(main) || local === a.commit) return false;
  try {
    git(['merge-base','--is-ancestor',a.commit,main]);
    git(['merge-base','--is-ancestor',local,a.commit]);
    return git(['rev-parse',a.commit+'^{tree}']).trim() === a.tree;
  } catch { return false; }
}
export const UPDATE_STEPS = ['preflight','verify','download','stage','migration','backup','switch','health','rollback'] as const;
const names: Record<string,string> = { download:'تنزيل الحزمة الموقّعة',migration:'مطابقة المخطط والهجرات', preflight:'فحص التوافق والمساحة',verify:'التحقق من المصدر والحزمة',stage:'تجهيز الإصدار الجديد',
 backup:'النسخ الاحتياطي واختبار الاستعادة',switch:'تبديل الإصدار',health:'فحص صحة النظام',rollback:'استعادة الإصدار السابق',complete:'اكتمل التحقق' };
const errors: Record<string,string> = { download:'تعذر تنزيل الحزمة أو مطابقة حجمها وبصمتها.',migration:'سجل الهجرات أو المخطط غير مطابق. يلزم فحص مستقل.', preflight:'البيئة أو المساحة أو التوافق غير مناسب.',verify:'تعذر إثبات المصدر أو سلامة الحزمة.',
 stage:'فشل التجهيز؛ لم يتم تبديل النسخة.',backup:'فشل النسخ أو اختبار الاستعادة؛ أوقف التحديث.',switch:'تعذر تبديل الإصدار.',
 health:'فشل فحص الصحة.',rollback:'تعذرت الاستعادة؛ يلزم تدخل مسؤول الخادم.',interrupted:'توقف التحديث قبل اكتماله.',
 recovered:'فشل التحديث وأعيد الإصدار السابق واجتاز فحص الصحة.' };
// Only an absent status file means the supervisor has no recorded job.
// A corrupt or unreadable record is an unknown outcome and must stop new requests.
export function readSupervisorStatus(read: () => string) {
  let text: string;
  try { text=read(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException)?.code==='ENOENT') return {phase:'idle' as const};
    throw new Error('UPDATE_STATUS_UNAVAILABLE');
  }
  try { return publicUpdateStatus(JSON.parse(text)); }
  catch { throw new Error('UPDATE_STATUS_UNAVAILABLE'); }
}

export function publicUpdateStatus(raw: unknown) {
  const invalid = () => { throw new Error('UPDATE_STATUS_INVALID'); };
  if (!raw || typeof raw!=='object' || Array.isArray(raw)) return invalid();
  const v = raw as Record<string,unknown>;
  if (typeof v.phase !== 'string' || !['running','done','error'].includes(v.phase) ||
      typeof v.step !== 'string' || !Object.hasOwn(names,v.step) ||
      typeof v.targetCommit !== 'string' || !FULL_SHA.test(v.targetCommit)) return invalid();
  if (v.localCommit!==undefined && v.localCommit!=='' &&
      (typeof v.localCommit!=='string' || !FULL_SHA.test(v.localCommit))) return invalid();
  if (v.phase!=='done' && (v.step==='complete' || (v.newCommit!==undefined && v.newCommit!==''))) return invalid();
  for(const time of [v.startedAt,v.finishedAt]) {
    if (time!==undefined && (typeof time!=='number' || !Number.isSafeInteger(time) || time<0)) return invalid();
  }
  if(typeof v.startedAt==='number' && typeof v.finishedAt==='number' && v.finishedAt<v.startedAt) return invalid();
  if (v.phase === 'done' && (v.step !== 'complete' || v.newCommit !== v.targetCommit)) return { phase:'error',step:'health',targetCommit:v.targetCommit,error:'لم يثبت نجاح فحص الصحة.' };
  if(v.operationId!==undefined && (typeof v.operationId!=='string'||!/^[0-9a-f]{32}$/.test(v.operationId)))return invalid();
  const recoveryRequired=v.phase==='error'&&v.step==='rollback'&&v.errorCode!=='recovered';
  return { ...(v.operationId?{operationId:v.operationId}:{}),...(recoveryRequired?{recoveryRequired:true}:{}),
    ...(v.errorCode==='recovered'&&v.phase==='error'&&v.step==='rollback'?{recovered:true}:{}),
    phase:v.phase,step:v.step,stepLabel:names[v.step],targetCommit:v.targetCommit,
    ...(typeof v.localCommit === 'string' && FULL_SHA.test(v.localCommit) ? {localCommit:v.localCommit}:{}),
    ...(v.phase === 'done' ? {newCommit:v.targetCommit}:{}),
    ...(v.phase === 'error' ? {error:errors[typeof v.errorCode === 'string' && Object.hasOwn(errors,v.errorCode) ? v.errorCode:v.step] || 'تعذر إكمال التحديث.'}:{}),
    ...(Number.isSafeInteger(v.startedAt)?{startedAt:v.startedAt}:{}),
    ...(v.phase!=="running"&&Number.isSafeInteger(v.finishedAt)?{finishedAt:v.finishedAt}:{}) };
}

// This code also runs in the independently provisioned, root-owned verifier.
// Pin whole Prisma trees (including seeds and all prior migration files) and
// both history validators. A signed maintenance offer never admits arbitrary DDL.
export function antennaExpansion(git:(args:string[])=>string,base:string,target:string):boolean {
  if(!FULL_SHA.test(base)||!FULL_SHA.test(target)||base===target)return false;
  const paths=['backend/prisma','deploy/check-migration-history.mjs','deploy/migrations-v24.json'];
  const before=['0e393b551a876fcb1684d1929e821df99b019fd4','8408755ef769a5dcad5b67c0b05bcd9139a51245','b79f2eb4a4478696af8178e32a27e59496b8ea60'];
  const after=['35f3817b9220d37aba029cd19459c259809b0461','dc4cd09586d9b7cdb294daded9e864264abe8195','7b146fcda4f6241664bd60186da395f85655eada'];
  const exact=(rev:string,ids:string[])=>git(['ls-tree',rev,'--',...paths]).trim()===paths.map((path,i)=>
    (i?'100644 blob ':'040000 tree ')+ids[i]+'\t'+path).join('\n');
  try{
    return exact(base,before)&&exact(target,after)&&
      git(['diff','--name-only','--no-renames','-z',base,target,'--','frontend/prisma','deploy/freeradius',
        'backend/freeradius-config','frontend/vps-install/safe-update','backend/src/server/server-update-policy.ts'])==='';
  }catch{return false;}
}

// A deliberate rollback is a higher, independently signed release on main.
// Only the application code rolls back. The database and supervisor stay put.
export function restoreSource(git:(args:string[])=>string,base:string,release:Pick<SignedRelease,'notes'|'commit'|'schemaPolicy'>) {
  if(!release.notes.startsWith('RESTORE-CODE '))return null;
  const match=/^RESTORE-CODE ([0-9a-f]{40})\n\S/.exec(release.notes);
  if(!match||release.schemaPolicy!=='unchanged'||!FULL_SHA.test(base)||!FULL_SHA.test(release.commit)||match[1]===base)
    throw Error('RESTORE_SOURCE');
  const source=match[1];
  git(['merge-base','--is-ancestor',source,base]);
  const paths=['frontend/src','backend/src','packages/shared-types/src','backend/antenna-worker.ts'];
  if(git(['diff','--name-only','--no-renames','-z',source,release.commit,'--',...paths])!=='' ||
     git(['diff','--name-only','--no-renames','-z',source,base,'--',...paths])==='')
    throw Error('RESTORE_CONTENT');
  return source;
}
