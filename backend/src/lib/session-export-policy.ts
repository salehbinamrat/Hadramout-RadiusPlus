// Pure validation and exact accounting display; no writes or router access.
export const SESSION_EXPORT_LIMIT = 10000;
export type ExportScope = {format:'excel'|'pdf';mode:'active'|'history';type:'pppoe'|'hotspot'|null;routerId:string|null;username:string|null;search:string|null;start:string|null;endExclusive:string|null};
const keys=new Set(['format','mode','type','routerId','username','search','startDate','endDate']);
function day(s:string|null):Date|null{
  if(s===null)return null;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||s<'1000-01-01'||s>'9999-12-30')throw new Error('invalid date');
  const d=new Date(s+'T00:00:00Z');
  if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==s)throw new Error('invalid date');
  return d;
}
export function parseSessionExport(params:URLSearchParams):ExportScope|null{
  try{
    for(const k of params.keys())if(!keys.has(k)||params.getAll(k).length!==1)return null;
    const format=params.get('format')??'excel',mode=params.get('mode')??'history',type=params.get('type')||null;
    if(format!=='excel'&&format!=='pdf'||mode!=='active'&&mode!=='history'||type!==null&&type!=='pppoe'&&type!=='hotspot')return null;
    const routerId=params.get('routerId')||null,username=params.get('username')||null,search=params.get('search')||null;
    if([routerId,username,search].some(v=>v!==null&&(v.length>253||/[\x00-\x1f]/.test(v))))return null;
    const start=day(params.get('startDate')),end=day(params.get('endDate'));
    if(mode==='active'&&(start||end)||start&&end&&start>end)return null;
    if(end)end.setUTCDate(end.getUTCDate()+1);
    const sqlDate=(d:Date|null)=>d?d.toISOString().slice(0,10)+' 00:00:00':null;
    return {format,mode,type,routerId,username,search,start:sqlDate(start),endExclusive:sqlDate(end)};
  }catch{return null;}
}
export type ExportRouter={id:string;name:string;nasname:string;ipAddress:string};
export function resolveExportRouter(routers:ExportRouter[],id:string|null):{addresses:string[]|null;error:'missing'|'ambiguous'|null}{
  if(!id)return {addresses:null,error:null};
  const r=routers.find(r=>r.id===id);if(!r)return {addresses:null,error:'missing'};
  const addresses=[...new Set([r.nasname,r.ipAddress].filter(Boolean))];
  if(!addresses.length)return {addresses:null,error:'missing'};
  if(routers.some(other=>other.id!==id&&[other.nasname,other.ipAddress].some(x=>addresses.includes(x))))return {addresses:null,error:'ambiguous'};
  return {addresses,error:null};
}
export function exactBytes(value:bigint|null):string{
  return value===null||value<BigInt(0)?'':value.toString();
}
export function addBytes(a:bigint|null,b:bigint|null):bigint|null{
  return a===null||b===null||a<BigInt(0)||b<BigInt(0)?null:a+b;
}
export function sumBytes(values:(bigint|null)[]):bigint|null{
  return values.reduce<bigint|null>((sum,v)=>addBytes(sum,v),BigInt(0));
}
export function displayBytes(value:bigint|null):string{
  if(value===null||value<BigInt(0))return 'N/A';
  const units=['B','KiB','MiB','GiB','TiB','PiB','EiB'];
  let unit=0,scale=BigInt(1);
  while(unit<units.length-1&&value>=scale*BigInt(1024)){scale*=BigInt(1024);unit++;}
  if(!unit)return value.toString()+' B';
  const hundredths=(value*BigInt(100)+scale/BigInt(2))/scale;
  return (hundredths/BigInt(100)).toString()+'.'+(hundredths%BigInt(100)).toString().padStart(2,'0')+' '+units[unit];
}

// Raw MariaDB integer projections use decimal text, avoiding driver-dependent
// signed/unsigned number coercion. Never recover an already rounded Number.
export function parseRecordedBytes(value:unknown):bigint|null{
  if(value===null)return null;
  if(typeof value!=='string'||!/^\d{1,20}$/.test(value))throw new Error('invalid accounting byte projection');
  return BigInt(value);
}
export function parseRecordedDuration(value:unknown):number|null{
  if(value===null)return null;
  if(typeof value!=='string'||!/^\d{1,10}$/.test(value))throw new Error('invalid accounting duration projection');
  const n=Number(value);
  if(!Number.isSafeInteger(n)||n<0||n>4294967295)throw new Error('invalid accounting duration range');
  return n;
}
