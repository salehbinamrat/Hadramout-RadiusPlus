import type { PrismaClient } from '@prisma/client';

type Database = Pick<PrismaClient, 'vpnServer' | 'vpnClient' | 'router'>;
export const localIds = ['__vps_wg_server__', '__vps_l2tp_server__'];
const listFields = {
  id:true, name:true, username:true, vpnServerId:true, vpnIp:true, vpnType:true,
  isActive:true, isRadiusServer:true, winboxPort:true, description:true, createdAt:true,
} as const;
const serverFields = {
  id:true, host:true, name:true, subnet:true, l2tpEnabled:true, sstpEnabled:true, pptpEnabled:true,
  wgEnabled:true, wgPublicKey:true, wgPort:true, gateway:true, openVpnEnabled:true, isActive:true,
} as const;
type Row = { id:string; vpnIp:string };
type Link = { vpnClientId:string|null; nasname:string; secret:string };

// Ambiguous addresses are common when two servers use the same pool. Use explicit links first.
function uniqueBy<T>(rows:T[], key:(value:T) => string|null) {
  const index = new Map<string,T|null>();
  for (const row of rows) {
    const id = key(row);
    if (id) index.set(id,index.has(id) ? null : row);
  }
  return index;
}

export function matchRouters<T extends Row>(clients:T[], entries:Link[]) {
  const linked = uniqueBy(entries, item => item.vpnClientId);
  const byIp = uniqueBy(entries, item => item.nasname);
  const owners = uniqueBy(clients, item => item.vpnIp);
  return clients.map(client => {
    const fallback = byIp.get(client.vpnIp);
    const match = linked.has(client.id) ? linked.get(client.id)
      : owners.get(client.vpnIp) && !fallback?.vpnClientId ? fallback : null;
    return {...client,nasSecret:match?.secret ?? null};
  });
}

async function enrich<T extends Row>(db:Database, clients:T[], single=false) {
  if (!clients.length) return [];
  const entries = await db.router.findMany({
    where:{ OR:[
      {vpnClientId:{in:clients.map(c => c.id)}},
      {nasname:{in:[...new Set(clients.map(c => c.vpnIp))]}},
    ] },
    select:{vpnClientId:true, nasname:true, secret:true},
  });
  if (single && entries.some(e => !e.vpnClientId) && !entries.some(e => e.vpnClientId === clients[0].id)) {
    const count = await db.vpnClient.count({where:{vpnIp:clients[0].vpnIp}});
    if (count !== 1) return [{...clients[0],nasSecret:null}];
  }
  return matchRouters(clients,entries);
}

export async function vpnClientDetail(db:Database,id:string) {
  const client = await db.vpnClient.findUnique({where:{id}});
  if (!client) return null;
  return (await enrich(db,[client],true))[0];
}

export async function vpnDirectory(db:Database,view:'summary'|'l2tp'|'full') {
  const options = {orderBy:{createdAt:'desc' as const}};
  if (view === 'l2tp') {
    const clients = await db.vpnClient.findMany({
      ...options, where:{vpnType:{in:['l2tp','L2TP']},isActive:true,vpnServer:{isActive:true}},
      select:{id:true, name:true, username:true, vpnType:true, vpnServerId:true, isRadiusServer:true,
        password:true, vpnServer:{select:{id:true,host:true,isActive:true}}},
    });
    const servers = new Map<string,{id:string;host:string}>();
    for (const {vpnServer} of clients) if (vpnServer.isActive && !localIds.includes(vpnServer.id)) {
      servers.set(vpnServer.id,{id:vpnServer.id,host:vpnServer.host});
    }
    return {clients:clients.map(({vpnServer:_,...row}) => row.isRadiusServer ? row : {...row,password:''}),vpnServers:[...servers.values()]};
  }
  const [clients,vpnServers] = await Promise.all([
    view === 'summary'
      ? db.vpnClient.findMany({...options,select:listFields})
      : db.vpnClient.findMany(options).then(rows => enrich(db,rows)),
    db.vpnServer.findMany({where:{isActive:true,id:{notIn:localIds}},orderBy:{name:'asc'},select:serverFields}),
  ]);
  const radiusServerIp = clients.find(c => c.isActive && c.isRadiusServer)?.vpnIp ?? null;
  return {clients,vpnServers,radiusServerIp};
}

// Settings forms and the WireGuard confirmation update different subsets of this record.
export function vpnProtocolPatch(input: Record<string,unknown>) {
  const names = ['l2tpEnabled','sstpEnabled','pptpEnabled','openVpnEnabled','wgEnabled'] as const;
  const update: Partial<Record<typeof names[number],boolean> & {apiPort:number; wgPort:number}> = {};
  for (const name of names) {
    const value = input[name];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') return null;
    update[name] = value;
  }
  for (const name of ['apiPort','wgPort'] as const) {
    const value = input[name];
    if (value === undefined) continue;
    if ((typeof value !== 'number' && typeof value !== 'string') ||
        !/^\d{1,5}$/.test(String(value)) || Number(value) < 1 || Number(value) > 65535) return null;
    update[name] = Number(value);
  }
  return update;
}
