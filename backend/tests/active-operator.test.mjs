// Real middleware and handlers. No external authentication, writes or network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';
const require = createRequire(import.meta.url);
const compiled = new Map();
function load(path, deps) {
  if (!compiled.has(path)) {
    const src = readFileSync(new URL('../src/' + path + '.ts',import.meta.url),'utf8');
    const { outputText } = ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});
    compiled.set(path,new Function('exports','require',outputText));
  }
  const methods = {};
  compiled.get(path)(methods, name => deps[name] ?? {});
  return methods;
}
function fixture(role = 'VIEWER') {
  const user = { role, id:'a', username:'alice', name:'A', isActive:true,
    userPermissions:[{permission:{key:'users.edit', isActive:true}}] };
  const state = { user, session:{user:{id:user.id,role}}, writes:[], unavailable:false };
  const grants = ['users.edit','settings.cron','notifications.view','customers.view'];
  const prisma = {
    adminUser:{
      findUnique:async()=>{if(state.unavailable) throw Error('offline');return state.user;},
      update:async args=>{state.writes.push(args);return {id:'b'};},
    },
    permission:{findMany:async ({where={}})=>grants.filter(k=>!where.key||where.key.in.includes(k)).map(key=>({key,id:key}))},
  };
  const deps = {
    'next-auth':{getServerSession:async()=>state.session},
    'next/server':{NextResponse:Response}, '@/server/db/client':{prisma},
    '@/server/services/permission-sync.service':{ensurePermissionsSynced:async()=>{}},
    '@/server/network/health-evaluator':{AlertCooldownTracker:class{}},
    '@/server/cron/jobs':{CRON_JOB_MAP:new Map([['auto_stop',{defaultEnabled:false}]])},
    '@/lib/api-response':{badRequest:()=>new Response(null,{status:400}),safeErrorResponse:()=>new Response(null,{status:500})},
    'cron-parser':require('cron-parser'),
  };
  deps['./permission-write'] = load('server/auth/permission-write',deps);
  const permissions = deps['@/server/auth/permissions'] = load('server/auth/permissions',deps);
  const auth = deps['@/server/middleware/api-auth'] = load('server/middleware/api-auth',deps);
  return {state, prisma, deps, permissions, auth, route: path=>load('app/api/'+path+'/route',deps)};
}
const params=id=>({params:Promise.resolve({id})});
test('revocation, stale role, absent user, unavailable database and missing session all fail closed',async()=>{
  const {state,auth,permissions} = fixture('SUPER_ADMIN');
  assert.equal((await auth.requirePermission('users.view','global')).authorized,true);
  state.user.isActive=false;
  assert.equal(await permissions.isSuperAdmin('a'),false);
  assert.deepEqual(await permissions.getUserPermissions('a'),[]);
  assert.equal((await auth.checkPermission('a','users.edit')).authorized,false);
  assert.equal((await auth.checkAuth()).response.status,403);
  state.user.isActive=true;
  state.user.role='VIEWER';
  assert.equal((await auth.requireAnyPermission(['users.edit'])).response.status,403);
  state.user=null;
  assert.equal((await auth.checkAuth()).response.status,403);
  state.unavailable=true;
  assert.equal((await auth.checkAuth()).response.status,503);
  state.session=null;
  assert.equal((await auth.checkAuth()).response.status,401);
});
test('a grant for scoped staff does not expose global accounts, notifications, roles or scheduled commands',async()=>{
  const {state,route,auth}=fixture();
  assert.equal((await auth.requirePermission('users.edit')).authorized,true);
  const r=await route('admin/users/[id]/permissions').GET({},params('a'));
  assert.deepEqual(await r.json(),{success:true,permissions:['users.edit'],userId:'a',role:'VIEWER',global:false});
  for (const [path,methods] of [
    ['admin/technicians',['GET','POST']],['admin/technicians/[id]',['PATCH','DELETE']],
    ['admin/users',['GET','POST']],['admin/users/[id]',['PUT','DELETE']],
    ['admin/users/[id]/permissions',['GET','PUT','DELETE']],['permissions/role/[role]',['GET']],
    ['cron',['GET','POST']],['cron/schedules',['GET','PUT','DELETE']],['cron/status',['GET']],
    ['cron/telegram',['GET','POST']],['notifications',['GET','PUT','DELETE']],
  ]) for(const method of methods) {
    const result=await route(path)[method]({headers:new Headers()},params('b'));
    assert.equal(result.status,403,path+' '+method);
  }
  assert.equal(state.writes.length,0);
});
test('invalid or empty grants never erase the custom list and fall back to a broader role',async()=>{
  const {permissions,state}=fixture('SUPER_ADMIN');
  for (const keys of [[],['stale'],['users.edit','stale'],['users.edit','users.edit'],[1]]) {
    assert.equal(await permissions.setUserPermissions('b',keys),false);
  }
  assert.equal(state.writes.length,0);
  assert.equal(await permissions.setUserPermissions('b',['users.edit']),true);
  assert.equal(state.writes.length,1);
  const write=state.writes[0].data.userPermissions;
  assert.deepEqual(write.deleteMany,{});
  assert.equal(write.createMany.data[0].permissionId,'users.edit');
});
test('role maintenance does not silently add permissions to a custom assignment', async()=>{
  const {deps,prisma}=fixture();
  let roles=0;
  deps['../../../prisma/seeds/permissions']={PERMISSIONS:[{key:'users.edit',category:'KEPEGAWAIAN'}],ROLE_TEMPLATES:{VIEWER:['users.edit']}};
  prisma.rolePermission={upsert:async()=>{roles++}};
  const r=await load('server/services/permission-sync.service',deps).syncPermissions();
  assert.equal(roles,1);
  assert.equal(r.userLinks,0);
});
test('schedule validates the expression and never turns on a disabled job implicitly',async()=>{
  const {prisma,route}=fixture('SUPER_ADMIN');
  const updates=[];
  prisma.cronScheduleConfig={upsert:async args=>updates.push(args)};
  const put=data=>route('cron/schedules').PUT({json:async()=>({jobType:'auto_stop', ...data})});
  assert.equal((await put({schedule:'0 99 * * *'})).status,400);
  assert.equal((await put({schedule:'0 5 * * *',enabled:'true'})).status,400);
  assert.equal(updates.length,0);
  assert.equal((await put({schedule:'0 5 * * *'})).status,200);
  assert.equal(updates[0].create.enabled,false);
  assert.equal('enabled' in updates[0].update,false);
});
test('editing an inactive account keeps its permissions separate from the active administrator', async()=>{
  const {state,prisma,route}=fixture('SUPER_ADMIN');
  prisma.adminUser.findUnique=async ({where})=>where.id==='a' ? state.user :
    {...state.user,id:'b',role:'VIEWER',isActive:false};
  const get=id=>route('admin/users/[id]/permissions').GET({},params(id));
  const edited=await get('b');
  assert.match(edited.headers.get('cache-control'),/no-store/);
  assert.deepEqual(await edited.json(),{success:true,userId:'a',subjectId:'b',permissions:['users.edit']});
  const self=await (await get('a')).json();
  assert.equal(self.global,true);
  assert.equal(self.userId,'a');
  assert.equal(self.subjectId,undefined);
});
test('subscriber list and all filter labels stay inside the selected router and branch',async()=>{
  const {state,prisma,deps,route}=fixture();
  state.user.userPermissions[0].permission.key='customers.view';
  const scope={userId:'a',role:'VIEWER',isGlobal:false,isDenied:false,allowedAreaId:'north',allowedRouterIds:['r1']};
  deps['@/server/auth/tenant-scope']=load('server/auth/tenant-scope',deps);
  deps['@/server/auth/resolve-operator-scope']={resolveSessionOperatorScope:async()=>scope};
  const queries=[];
  prisma.pppoeUser={findMany:async({where})=>{
    queries.push(where);
    return [{id:'one',routerId:'r1',areaId:'north',profileId:'p1'},
      {id:'two',routerId:'r1',areaId:'south',profileId:'p2'},
      {id:'three',routerId:'r2',areaId:'north',profileId:'p3'}];
  }};
  prisma.odpCustomerAssignment={findMany:async({where})=>{
    assert.deepEqual(where.customerId.in,['one']);
    return [{customerId:'one',odp:{id:'d1',name:'first'}}];
  }};
  for(const key of ['router','pppoeProfile','networkODP']) {
    prisma[key]={findMany:async({where})=>where.id.in.map(id=>({id}))};
  }
  const get=id=>route('users/list').GET({nextUrl:new URL('https://fixture.invalid/?search=x&routerId='+id)});
  assert.equal((await get('r2')).status,403);
  assert.equal(queries.length,0);
  const {users,filters}=await (await get('r1')).json();
  assert.equal(queries[0].routerId,'r1');
  assert.equal(queries[0].areaId,'north');
  assert.deepEqual(users.map(u=>u.id),['one']);
  assert.equal('areaId' in users[0],false);
  assert.deepEqual(filters.routers,[{id:'r1'}]);
  assert.deepEqual(filters.profiles,[{id:'p1'}]);
  assert.deepEqual(filters.odps,[{id:'d1'}]);
});
