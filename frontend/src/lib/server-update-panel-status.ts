export type UpdatePhase = 'idle' | 'running' | 'done' | 'error';
export type UpdatePanelStatus = { phase: UpdatePhase; operationId?:string; recoveryRequired?:boolean; recovered?:boolean; step?: string; stepLabel?: string; targetCommit?: string; newCommit?: string; localCommit?: string; startedAt?: number; finishedAt?: number; error?: string };
const sha = /^[a-f0-9]{40}$/;
export function validUpdatePanelStatus(value: unknown): value is UpdatePanelStatus {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v.phase === 'idle') return Object.keys(v).every(k=>k==='phase');
  if(v.operationId!==undefined&&(typeof v.operationId!=='string'||!/^[a-f0-9]{32}$/.test(v.operationId)))return false;
  if((v.recoveryRequired!==undefined||v.recovered!==undefined)&&
    (v.phase!=='error'||v.step!=='rollback'||(v.recoveryRequired===true)===(v.recovered===true)))return false;
  if (v.localCommit !== undefined && (typeof v.localCommit !== 'string' || !sha.test(v.localCommit))) return false;
  for (const key of ['startedAt','finishedAt']) if (v[key] !== undefined && (!Number.isSafeInteger(v[key]) || Number(v[key]) < 0)) return false;
  for (const key of ['step','stepLabel','error']) if (v[key] !== undefined && typeof v[key] !== 'string') return false;
  if (typeof v.startedAt==='number' && typeof v.finishedAt==='number' && v.finishedAt<v.startedAt) return false;
  if (v.phase!=='done' && (v.newCommit!==undefined || v.step==='complete')) return false;
  if (v.step!==undefined && !['preflight','verify','download','migration','stage','backup','switch','health','rollback','complete'].includes(String(v.step))) return false;
  if (typeof v.phase!=='string' || !['running','done','error'].includes(v.phase) || typeof v.targetCommit !== 'string' || !sha.test(v.targetCommit)) return false;
  return v.phase !== 'done' || (v.step === 'complete' && v.newCommit === v.targetCommit);
}
export function canConfirmUpdate(input: { fresh: boolean; phase?: UpdatePhase; checking: boolean; pending: boolean; ready?: boolean; hasUpdate?: boolean; target?: string; installed?: string; expiresAt?: string }): boolean {
  return (input.expiresAt === undefined || Date.parse(input.expiresAt) > Date.now()) &&
    input.fresh && (input.phase === 'idle' || input.phase === 'done' || input.phase === 'error') && !input.checking && !input.pending && !!input.ready && !!input.hasUpdate &&
    typeof input.target === 'string' && sha.test(input.target) && typeof input.installed === 'string' && sha.test(input.installed) && input.target !== input.installed;
}

export function validUpdateOffer(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v.storage !== undefined && (!v.checks || typeof v.checks !== 'object' || !Object.hasOwn(v.checks, 'space'))) return false;
  if (v.checks !== undefined) {
    if (!v.checks || typeof v.checks !== 'object' || Array.isArray(v.checks)) return false;
    const checks = v.checks as Record<string, unknown>;
    const fields = ['source', 'build', 'supervisor', 'publisher'];
    if (Object.hasOwn(checks, 'space')) {
      fields.push('space');
      const storage = v.storage as Record<string,unknown> | null;
      const required = storage?.requiredMiB ?? 4096;
      if (typeof required !== 'number' || !Number.isSafeInteger(required) || required < 4096) return false;
      if (storage === null) {
        if (checks.space !== false) return false;
      } else if (!storage ||
          ![storage.appMiB,storage.backupMiB,storage.retained].every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) ||
          storage.enough !== checks.space || checks.space !== (Math.min(Number(storage.appMiB),Number(storage.backupMiB)) >= required)) return false;
    }
    if (Object.hasOwn(checks, 'recovery')) fields.push('recovery');
    const extra = ['measurement','request','accounting','sameOrigin'];
    if (extra.some(key => Object.hasOwn(checks,key))) {
      fields.push(...extra,'recovery','space');
      const storage = v.storage as Record<string,unknown> | null;
      if (checks.measurement !== (storage?.requiredMiB != null)) return false;
    }
    if (!fields.every(name => typeof checks[name] === 'boolean') || v.ready !== fields.every(name => checks[name])) return false;
  }
  if (typeof v.ready !== 'boolean' || typeof v.hasUpdate !== 'boolean' || !Array.isArray(v.commits)) return false;
  if (v.reason !== undefined && typeof v.reason !== 'string') return false;
  for (const key of ['localCommit','remoteCommit','mainCommit']) {
    const s = v[key];
    if (typeof s !== 'string' || (s !== 'unknown' && !sha.test(s))) return false;
  }
  if (!v.commits.every(c => c && typeof c === 'object' && typeof c.hash === 'string' && typeof c.subject === 'string')) return false;
  if (v.tagPresent !== undefined && v.tagPresent !== null && typeof v.tagPresent !== 'boolean') return false;
  if (v.hasUpdate && v.tagPresent !== undefined && v.tagPresent !== true) return false;
  if (!v.hasUpdate) return v.approval === null && v.restored==null;
  if (typeof v.localCommit !== 'string' || !sha.test(v.localCommit) || typeof v.mainCommit !== 'string' || !sha.test(v.mainCommit)) return false;
  if (!v.approval || typeof v.approval !== 'object') return false;
  const a = v.approval as Record<string, unknown>;
  if(a.schemaPolicy!==undefined && !['unchanged','airmax-24-to-25'].includes(String(a.schemaPolicy)))return false;
  if(v.restored!=null && (typeof v.restored!=='string'||!sha.test(v.restored)||v.restored===v.localCommit||
      a.schemaPolicy!=='unchanged'||typeof a.notes!=='string'||!a.notes.startsWith('RESTORE-CODE '+v.restored+'\n')))return false;
  if(typeof a.notes==='string' && a.notes.startsWith('RESTORE-CODE ') && !v.restored)return false;
  if (a.version !== undefined && (typeof a.expiresAt !== 'string' || !Number.isFinite(Date.parse(a.expiresAt)))) return false;
  return typeof a.commit === 'string' && sha.test(a.commit) && a.commit === v.remoteCommit &&
    a.commit !== v.localCommit && typeof a.archiveSha256 === 'string' && /^[a-f0-9]{64}$/.test(a.archiveSha256);
}

// A persisted completion is historical; a new verified offer is authoritative.
export function installedUpdateCommit(offerLocal?: string, status?: UpdatePanelStatus | null): string | undefined {
  if (typeof offerLocal === 'string' && sha.test(offerLocal)) return offerLocal;
  if (status?.phase === 'done' && validUpdatePanelStatus(status)) return status.newCommit;
  if (typeof status?.localCommit === 'string' && sha.test(status.localCommit)) return status.localCommit;
  return undefined;
}

// Keep only public identifiers for a submission whose reply may have been
// lost. No credential, approval, signature or confirmation survives a reload.
export type UpdateAttempt = {operationId:string; targetCommit:string; archiveSha256:string};
const attemptKey = 'hadramout.update.pending.v1';

export function readUpdateAttempt(): UpdateAttempt | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(attemptKey) ?? 'null');
    if (typeof v?.operationId !== 'string' || !/^[a-f0-9]{32}$/.test(v.operationId) ||
        typeof v.targetCommit !== 'string' || !sha.test(v.targetCommit) ||
        typeof v.archiveSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(v.archiveSha256)) return null;
    return {operationId:v.operationId, targetCommit:v.targetCommit, archiveSha256:v.archiveSha256};
  } catch { return null; }
}

export function rememberUpdateAttempt(attempt: UpdateAttempt) {
  try { sessionStorage.setItem(attemptKey, JSON.stringify(attempt)); }
  catch { /* The mounted panel still holds its in-memory copy. */ }
}

export function forgetUpdateAttempt(attempt: UpdateAttempt) {
  // A second instance of the panel may already be following another job.
  try {
    if (readUpdateAttempt()?.operationId === attempt.operationId) sessionStorage.removeItem(attemptKey);
  } catch { /* Storage can be disabled in a private browser. */ }
}

export function attemptStatus(attempt: UpdateAttempt, current: UpdatePanelStatus,
  history: UpdatePanelStatus[] | null): UpdatePanelStatus | undefined {
  return [current, ...(history ?? [])].find(row =>
    row.operationId === attempt.operationId && row.targetCommit === attempt.targetCommit);
}
