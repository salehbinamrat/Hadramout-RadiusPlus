// This file only models an offline plan. Never serialize the route inventories or keys.
import {planGateway, type Template} from './cloud-gateway.ts';

export type PairSettings = {host:string; port:string; subnet:string};
export type PairInput = PairSettings & {aws:string; dell:string};
const kind = 'radiusplus-lightsail';
const invalid = 'اختر ملف خطة Lightsail صالحًا. لا تستورد مفاتيح أو ملفات إعداد WireGuard.';

export function normalizeAddress(value:string) {
  return value.replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0) & 15));
}

function validate({host,port,subnet}:PairSettings) {
  if (['1812','1813','3799'].includes(port)) throw new Error('اختر منفذًا مختلفًا عن منافذ راديوس والفصل.');
  if (host.length>15 || port.length>5 || subnet.length>18) throw new Error(invalid);
  planGateway({host,port,subnet,existing:'',sites:[]});
  return {host,port,subnet};
}

export function savePair(input:PairSettings) {
  return JSON.stringify({kind,version:1,...validate(input)},null,2);
}

export function readPair(raw:string):PairSettings {
  try {
    if (!raw || raw.length>2048) throw new Error();
    const p=JSON.parse(raw);
    if (!p || Object.keys(p).sort().join(',')!=='host,kind,port,subnet,version' ||
        p.version!==1 || p.kind!==kind || ![p.host,p.port,p.subnet].every(v=>typeof v==='string')) {
      throw new Error();
    }
    return validate(p);
  } catch {
    // JSON parser diagnostics can include fragments of a mistakenly selected secret.
    throw new Error(invalid);
  }
}

export function pairTemplates(input:PairInput):Template[] {
  const settings=validate(input);
  for (const [name,ranges] of [['AWS',input.aws],['Dell',input.dell]]) {
    if (ranges.length>2048 || !ranges.split(/[\s,،]+/).some(Boolean)) {
      throw new Error('أدخل شبكات '+name+' الحالية بصيغة CIDR لمراجعة التداخل.');
    }
    try {
      planGateway({...settings,existing:ranges,sites:[]});
    } catch (error) {
      throw new Error(name+' — '+(error instanceof Error ? error.message : 'تحقق من الشبكات الحالية.'));
    }
  }
  // The pair never forwards for a third peer and carries no route to a LAN.
  return planGateway({...settings,existing:input.aws+','+input.dell,sites:[]}).map(device=>({
    ...device,name:device.id==='hub'?'بوابة AWS Lightsail':'خادم Dell المحلي'
  }));
}
