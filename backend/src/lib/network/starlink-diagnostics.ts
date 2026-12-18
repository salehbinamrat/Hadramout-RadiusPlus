import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access } from 'node:fs/promises';
import { privateIPv4 } from './starlink-inventory';

const run = promisify(execFile);
const binary = '/usr/local/bin/grpcurl';
const protoDir = '/etc/hadramout-radius/starlink';
const identityPattern = /^ut[a-zA-Z0-9_-]{3,96}$/;
const alertKeys = ['dishIsHeating','dishThermalThrottle','dishThermalShutdown','powerSupplyThermalThrottle','motorsStuck','mastNotNearVertical','slowEthernetSpeeds','softwareInstallPending','movingTooFastForPolicy','obstructed'] as const;
type Diagnostics = { id:string; hardwareVersion:string|null; softwareVersion:string|null; disablementCode:string|null; activeAlerts:string[]|null };
type Result = {state:'diagnostics-verified'; diagnostics:Diagnostics} | {state:'identity-unconfigured'|'identity-mismatch'|'diagnostics-unavailable'|'diagnostics-failed'};

export function expectedStarlinkIdentity(key:string|null, raw=process.env.HADRAMOUT_STARLINK_DEVICE_IDS||''):string|null {
  if(!key||! /^[a-zA-Z0-9_-]{1,60}$/.test(key)||raw.length>16000)return null;
  try {
    const map=JSON.parse(raw);
    if(!map||typeof map!=='object'||Array.isArray(map)||!Object.hasOwn(map,key))return null;
    const id=map[key];
    return typeof id==='string'&&identityPattern.test(id)&&Object.values(map).filter(v=>v===id).length===1?id:null;
  }catch{return null;}
}
function record(value:unknown):Record<string,unknown>|null {
  return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;
}
function display(value:unknown):string|null {
  return typeof value==='string'&&/^[a-zA-Z0-9_.+-]{1,160}$/.test(value)?value:null;
}
export function parseStarlinkDiagnostics(raw:unknown, expected:string):Result {
  if(!identityPattern.test(expected))return {state:'identity-unconfigured'};
  const response=record(raw);
  const dish=record(response?.dishGetDiagnostics);
  if(!dish||response?.wifiGetDiagnostics!==undefined||typeof dish.id!=='string'||!identityPattern.test(dish.id))return {state:'diagnostics-failed'};
  if(dish.id!==expected)return {state:'identity-mismatch'};
  const alerts=record(dish.alerts);
  // Absent alerts are unknown, not proof of no alarms.
  const activeAlerts=alerts&&alertKeys.every(k=>alerts[k]===undefined||typeof alerts[k]==='boolean')?alertKeys.filter(k=>alerts[k]===true):null;
  return {state:'diagnostics-verified',diagnostics:{id:expected,hardwareVersion:display(dish.hardwareVersion),softwareVersion:display(dish.softwareVersion),disablementCode:display(dish.disablementCode),activeAlerts}};
}
export async function readStarlinkDiagnostics(host:string,expected:string|null):Promise<Result>{
  if(!expected||!identityPattern.test(expected))return {state:'identity-unconfigured'};
  if(!privateIPv4(host))return {state:'diagnostics-failed'};
  try {await access(binary);await access(protoDir+'/device.proto');}
  catch{return {state:'diagnostics-unavailable'};}
  try {
    const {stdout}=await run(binary,['-plaintext','-max-time','4','-import-path',protoDir,'-proto','device.proto','-d','{"getDiagnostics":{}}',host+':9200','SpaceX.API.Device.Device/Handle'],{encoding:'utf8',timeout:5000,maxBuffer:64*1024,windowsHide:true});
    return parseStarlinkDiagnostics(JSON.parse(stdout),expected);
  }catch{return {state:'diagnostics-failed'};}
}
