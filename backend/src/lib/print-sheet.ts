import { createHash } from 'node:crypto';

export function pdfGrid(width:number, height:number, a4: Record<string,number>, roll:boolean) {
  const gap = roll ? 0 : a4.gapMm ?? 3;
  const margin = roll ? 0 : a4.marginMm ?? 6;
  const cols = roll ? 1 : Math.min(a4.columns ?? 3, Math.floor((210 - 2 * margin + gap) / (width + gap)));
  const rows = roll ? 1 : Math.min(a4.rows ?? 7, Math.floor((297 - 2 * margin + gap) / (height + gap)));
  if (![cols,rows].every(n=>Number.isInteger(n)&&n>0) || ![gap,margin].every(n=>Number.isFinite(n)&&n>=0))
    return null;
  return {cols,rows,gap,margin};
}

export type DesignVersion = {id:string; updatedAt:Date; capacity?:number};

export function designDigest(templates:DesignVersion[]) {
  return createHash('sha256').update(JSON.stringify(templates.map(t=>[t.id,t.updatedAt.toISOString()]))).digest('hex');
}

export function sheetCount(templates:DesignVersion[]) {
  let previous:string|undefined, left=0, count=0;
  for(const template of templates) {
    if(!template.capacity)return undefined;
    if(previous!==template.id || left===0){
      previous=template.id;
      left=template.capacity;
      count++;
    }
    left--;
  }
  return count;
}
