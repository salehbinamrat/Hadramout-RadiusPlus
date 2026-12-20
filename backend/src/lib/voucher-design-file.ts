// Portable design v1. This is data, not executable HTML or an approved print template.
import type {CardElement, CardField, CardSize} from './voucher-visual-layout';
export const MAX_DESIGN_BYTES=8*1024*1024;
export const MAX_IMAGE_BYTES=5*1024*1024;
const fonts=new Set(['Cairo, sans-serif','Tajawal, sans-serif','monospace','Arial, sans-serif']);
const samples:Record<CardField,string>={username:'USER1234',password:'PASS5678',profile:'باقة 5 GB',price:'500',validity:'7 أيام',quota:'5 GB',duration:'24 ساعة',serial:'SN-0001',network:'حضرموت راديوس',agentContact:'الوكيل · 7XXXXXXXX',qr:'QR',custom:''};
export type DesignMode='username-only'|'same'|'different';
export type DesignFit='contain'|'cover'|'fill';
export type DesignImage={type:'image/png'|'image/jpeg'|'image/webp';base64:string};
export type CardDesign={version:1;name:string;size:CardSize;mode:DesignMode;fit:DesignFit;items:CardElement[];background:DesignImage|null};
function record(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v);}
function exact(v:Record<string,unknown>,keys:string[]):boolean{return Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));}
function number(v:unknown,min:number,max:number):v is number{return typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;}
function bad():never{throw new Error('Invalid card design');}
export function decodeDesignImage(v:unknown):{type:DesignImage['type'];bytes:Uint8Array}{
 if(!record(v)||!exact(v,['type','base64'])||typeof v.base64!=='string'||!v.base64.length||v.base64.length>Math.ceil(MAX_IMAGE_BYTES/3)*4||v.base64.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(v.base64))return bad();
 const type=v.type;
 if(type!=='image/png'&&type!=='image/jpeg'&&type!=='image/webp')return bad();
 let raw:string;
 try{raw=atob(v.base64);}catch{return bad();}
 if(raw.length>MAX_IMAGE_BYTES||btoa(raw)!==v.base64)return bad();
 const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
 const prefix=(p:number[],offset=0)=>p.every((n,i)=>bytes[offset+i]===n);
 if(type==='image/png'&&!prefix([137,80,78,71,13,10,26,10]))return bad();
 if(type==='image/jpeg'&&!prefix([255,216,255]))return bad();
 if(type==='image/webp'&&(!prefix([82,73,70,70])||!prefix([87,69,66,80],8)))return bad();
 return {type,bytes};
}
/** Export the exact background displayed/saved by the editor. Never fetch a legacy URL or silently omit it. */
export function designImageFromDataUrl(value: string | null): DesignImage | null {
 if (value === null) return null;
 if (value.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 32) return bad();
 const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
 if (!match) return bad();
 const image = {type: match[1] as DesignImage['type'], base64: match[2]};
 decodeDesignImage(image);
 return image;
}
export function parseCardDesign(v:unknown):CardDesign{
 if(!record(v)||!exact(v,['version','name','size','mode','fit','items','background'])||v.version!==1||typeof v.name!=='string'||!v.name.trim()||v.name.length>80||/[\u0000-\u001f\u007f]/.test(v.name))return bad();
 if(!record(v.size)||!exact(v.size,['width','height'])||!number(v.size.width,20,210)||!number(v.size.height,10,297))return bad();
 const size={width:v.size.width,height:v.size.height};
 const mode=v.mode,fit=v.fit;
 if(mode!=='username-only'&&mode!=='same'&&mode!=='different')return bad();
 if(fit!=='contain'&&fit!=='cover'&&fit!=='fill')return bad();
 if(!Array.isArray(v.items)||v.items.length>32)return bad();
 const seen=new Set<string>();
 const items=v.items.map((item:unknown):CardElement=>{
  if(!record(item)||!exact(item,['id','field','x','y','width','height','fontPt','color','bold','align','text',...(Object.hasOwn(item,'fontFamily')?['fontFamily']:[])])||typeof item.id!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(item.id)||seen.has(item.id)||typeof item.field!=='string'||!Object.hasOwn(samples,item.field))return bad();
  const field=item.field as CardField;
  if(!number(item.width,2,size.width)||!number(item.height,2,size.height)||!number(item.x,0,size.width)||!number(item.y,0,size.height)||item.x+item.width>size.width+0.000001||item.y+item.height>size.height+0.000001||!number(item.fontPt,4,72)||typeof item.color!=='string'||!/^#[0-9a-fA-F]{6}$/.test(item.color)||typeof item.bold!=='boolean'||(item.align!=='left'&&item.align!=='center'&&item.align!=='right')||typeof item.text!=='string'||item.text.length>120)return bad();
  if(Object.hasOwn(item,'fontFamily')&&(typeof item.fontFamily!=='string'||!fonts.has(item.fontFamily)))return bad();
  seen.add(item.id);
  // Non-custom fields never import real account credentials or arbitrary display values.
  return {id:item.id,field,x:item.x,y:item.y,width:item.width,height:item.height,fontPt:item.fontPt,...(typeof item.fontFamily==='string'?{fontFamily:item.fontFamily}:{}),color:item.color,bold:item.bold,align:item.align,text:field==='custom'?item.text:samples[field]};
 });
 let background:DesignImage|null=null;
 if(v.background!==null){const decoded=decodeDesignImage(v.background);background={type:decoded.type,base64:(v.background as {base64:string}).base64};}
 return {version:1,name:v.name.trim(),size,mode,fit,items,background};
}
