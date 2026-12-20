import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, lstat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { privateIPv4, uniqueSettings, identityPattern, compileStarlinkInventory, configuredStarlinkInventory } from './starlink-inventory.ts';

const run = promisify(execFile);
const binary = '/usr/local/bin/grpcurl';
const protoDir = '/etc/hadramout-radius/starlink';
const alertKeys = ['dishIsHeating','dishThermalThrottle','dishThermalShutdown','powerSupplyThermalThrottle','motorsStuck','mastNotNearVertical','slowEthernetSpeeds','softwareInstallPending','movingTooFastForPolicy','obstructed'] as const;
type Diagnostics = { id:string; hardwareVersion:string|null; softwareVersion:string|null; disablementCode:string|null; activeAlerts:string[]|null };
type Result = {state:'diagnostics-verified'; diagnostics:Diagnostics} | {state:'identity-unconfigured'|'identity-mismatch'|'diagnostics-unavailable'|'diagnostics-failed'};

export function expectedStarlinkIdentity(key: string | null, raw?: string) {
  return raw === undefined ? configuredStarlinkInventory().identity(key) : uniqueSettings(raw, value => identityPattern.test(value))(key);
}

export function starlinkReadiness(endpoints?: string, ids?: string, inventory?: string) {
  const settings = endpoints === undefined && ids === undefined && inventory === undefined
    ? configuredStarlinkInventory() : compileStarlinkInventory(endpoints ?? '', ids ?? '', inventory);
  const readiness = (key: string | null) => ({
    routeConfigured: !!settings.endpoint(key), identityConfigured: !!settings.identity(key),
  });
  // Server-only lookup for comparing persisted probe bindings. A readiness
  // row exposes the flags above, never the values returned here.
  const binding = (key: string | null) => ({ host: settings.endpoint(key), expected: settings.identity(key) });
  return Object.assign(readiness, { configuration: settings.configuration, binding });
}

async function provisioned(path:string,mode:number,directory=false) {
  try {
    const st = await lstat(/* turbopackIgnore: true */ path);
    if (st.uid !== 0 || (st.mode & 0o022) !== 0 || (directory ? !st.isDirectory() : !st.isFile() || !st.size)) return false;
    await access(/* turbopackIgnore: true */ path,mode);
    return true;
  } catch { return false; }
}

export async function diagnosticTools() {
  const [grpcurl,dir,definition] = await Promise.all([
    provisioned(binary,constants.X_OK), provisioned(protoDir,constants.X_OK,true),
    provisioned(protoDir+'/device.proto',constants.R_OK),
  ]);
  return {grpcurl,definition:dir && definition};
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
  const status=record(response?.status);
  if (response?.status !== undefined && (!status || (status.code !== undefined && status.code !== 0))) return {state:'diagnostics-failed'};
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
  const tools=await diagnosticTools();
  if(!tools.grpcurl || !tools.definition)return {state:'diagnostics-unavailable'};
  try {
    const {stdout}=await run(binary,['-plaintext','-max-time','4','-import-path',protoDir,'-proto','device.proto','-d','{"getDiagnostics":{}}',host+':9200','SpaceX.API.Device.Device/Handle'],{encoding:'utf8',timeout:5000,maxBuffer:64*1024,windowsHide:true});
    return parseStarlinkDiagnostics(JSON.parse(stdout),expected);
  }catch{return {state:'diagnostics-failed'};}
}
