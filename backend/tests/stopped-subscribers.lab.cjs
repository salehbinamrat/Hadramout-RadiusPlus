// Disposable MariaDB only. From backend: node --conditions=react-server --import tsx --test tests/stopped-subscribers.lab.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');

test('M20 | stopped subscribers, financial references and scope', async t => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(url.hostname, '127.0.0.1');
  assert.match(url.pathname, /^\/(phase3_qa|phase4_stopped)$/);
  assert.equal(url.search, '');
  const db = new PrismaClient();
  const prefix = 'm20-' + randomUUID().slice(0, 10);
  const confirmPassword = randomUUID();
  const adminId = prefix + '-admin', areaId = prefix + '-area';
  const auth = { authorized: true, session: { user: { id: adminId, role: 'SUPER_ADMIN' } } };
  let scope = { isGlobal: true, isDenied: false, allowedRouterIds: null };
  const noop = async () => {};
  const stubs = {
    'next/server': { NextResponse: Response },
    '@/server/db/client': { prisma: db },
    '@/server/middleware/api-auth': { requirePermission: async () => auth },
    '@/server/auth/resolve-operator-scope': { resolveSessionOperatorScope: async () => scope },
    '@/server/services/activity-log.service': { logActivity: noop },
    '@/server/services/mikrotik/ppp-secret.service': {},
    '@/server/services/radius/online-status.service': {},
    '@/server/services/radius/coa.service': { sendDisconnectRequest: async () => { throw Error('Unexpected NAS call'); } },
    '@/server/services/radius/verified-disconnect': { disconnectSessions: t.mock.fn(async () => 0) },
    '@/server/services/radius/coa-handler.service': { disconnectPPPoEUser: async () => { throw Error('offline'); } },
    '@/server/services/notifications/dispatcher.service': { NotificationService: { notifyUserStatusChange: noop } },
    '@/server/cache/redis': { CACHE_KEYS: {}, invalidateKey: noop },
    './upload-claim': require('../src/server/services/upload-claim.ts'),
    './external-task.service': require('../src/server/services/external-task.service.ts'),
  };
  // Exercise the actual route, service, Prisma relations, transaction and outbox.
  function load(path) {
    const source = readFileSync('src/' + path + '.ts', 'utf8');
    const js = ts.transpileModule(source, {compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
    }}).outputText;
    const handlers = {};
    new Function('exports','require',js)(handlers, key => stubs[key] ?? require(key));
    return handlers;
  }
  stubs['./subscriber-register'] = stubs['@/server/services/subscriber-register'] = load('server/services/subscriber-register');
  stubs['@/server/services/pppoe.service'] = load('server/services/pppoe.service');
  stubs['@/server/services/pppoe-restore.service'] = load('server/services/pppoe-restore.service');
  const { DELETE } = load('app/api/pppoe/users/route');
  const { PUT } = load('app/api/pppoe/users/status/route');
  const repair = load('app/api/admin/pppoe/repair-auto-stop/route');
  const ids = [1,2,3].map(n => prefix + n);
  const [first, middle, last] = ids;
  const remove = (body, id = '') => DELETE(new Request('http://localhost/api/pppoe/users' + (id ? '?id=' + id : ''),
    { method: 'DELETE', body: JSON.stringify({ confirmPassword, ...body }) }));
  const activate = userId => PUT(new Request('http://localhost/api/pppoe/users/status',
    { method: 'PUT', body: JSON.stringify({ userId, status: 'active', expectedStatus: 'stop' }) }));
  const seed = (id, extra = {}) => db.pppoeUser.create({ data: {
    id, name:id, username:id, status:'stop', phone:'', password:randomUUID(), ...extra,
  }});
  const matches = { startsWith: prefix };
  try {
    await db.adminUser.create({ data: { id:adminId, username:adminId, name:adminId, role:'SUPER_ADMIN',
      password:await bcrypt.hash(confirmPassword, 4) } });
    for (const id of ids) {
      await seed(id);
      await db.radcheck.create({data:{username:id,attribute:'Auth-Type',value:'Reject'}});
    }
    await db.invoice.create({data:{id:middle, invoiceNumber:middle, status:'PAID', userId:middle, amount:5000, dueDate:new Date()}});
    await db.payment.create({data:{id:middle,invoiceId:middle,amount:5000,method:'cash',status:'completed'}});
    await t.test('confirmed batch deletes first and last only, preserving financial and RADIUS records', async () => {
      assert.equal((await remove({userIds:ids,confirmPassword:''})).status,400);
      assert.equal((await remove({userIds:[first,first]})).status,400);
      assert.equal((await remove({userIds:ids},first)).status,400);
      assert.equal((await remove({},middle)).status,409);
      const result = await (await remove({userIds:ids})).json();
      assert.deepEqual(result.results.map(r=>[r.id,r.deleted]), [[first,true],[middle,false],[last,true]]);
      assert.deepEqual([result.deleted,result.failed],[2,1]);
      assert.match(result.results[1].error,/مالي/);
      const rows = await db.pppoeUser.findMany({ where:{id:matches,status:'stop'},select:{id:true}});
      assert.deepEqual(rows,[{id:middle}]);
      assert.equal((await db.invoice.findUniqueOrThrow({where:{id:middle}})).userId,middle);
      assert.equal((await db.payment.findUniqueOrThrow({where:{id:middle}})).amount,5000);
      assert.deepEqual(await db.radcheck.findMany({where:{username:matches},select:{username:true}}),[{username:middle}]);
      assert.equal(await db.externalTask.count({where:{entityId:matches,operation:'coa_disconnect'}}),2);
      assert.equal(await db.externalTask.count({where:{entityId:middle}}),0);
    });
    await t.test('stale state, standalone balance and legacy proof each block deletion', async () => {
      const other = ['active','wallet','proof'].map(x => prefix+x);
      await seed(other[0],{status:'active'});
      await seed(other[1],{balance:1});
      await seed(other[2]);
      await db.paymentProof.create({data:{invoiceId:middle,username:other[2],amount:5000}});
      const result = await (await remove({userIds:other})).json();
      assert.deepEqual([result.deleted,result.failed],[0,3]);
      assert.equal(await db.pppoeUser.count({where:{id:{in:other}}}),3);
      assert.equal((await activate(other[0])).status,409);
    });
    await t.test('scope limits repair and activation, a failed disconnect cannot undo the committed change', async () => {
      await db.pppoeArea.create({data:{id:areaId,name:areaId}});
      const allowed = prefix+'allowed';
      await seed(allowed,{areaId});
      scope = {isGlobal:false,isDenied:false,allowedRouterIds:[],allowedAreaId:areaId};
      assert.equal((await activate(middle)).status,404);
      assert.deepEqual((await (await repair.GET()).json()).data.map(x=>x.id), [allowed]);
      const skipped = await (await repair.POST({json:async()=>({userIds:[middle]})})).json();
      assert.equal(skipped.results[0].restored,false);
      await db.radcheck.create({data:{username:allowed,attribute:'Auth-Type',value:'Reject',nas_identifier:'unrelated'}});
      const activation = await activate(allowed);
      assert.equal(activation.status,200);
      const response = await activation.json();
      assert.deepEqual(Object.keys(response.user).sort(),['id','status','updatedAt','username']);
      assert.equal(response.coa.success,false);
      assert.equal(stubs['@/server/services/radius/verified-disconnect'].disconnectSessions.mock.callCount(),0);
      assert.equal(await db.radcheck.count({where:{username:allowed,nas_identifier:'unrelated',attribute:'Auth-Type'}}),1);
      assert.equal((await db.pppoeUser.findUniqueOrThrow({where:{id:allowed}})).status,'active');
      assert.equal((await db.pppoeUser.findUniqueOrThrow({where:{id:middle}})).status,'stop');
    });
  } finally {
    await db.externalTask.deleteMany({where:{entityId:matches}});
    await db.paymentProof.deleteMany({where:{username:matches}});
    await db.payment.deleteMany({where:{id:middle}});
    await db.invoice.deleteMany({where:{id:middle}});
    await db.radcheck.deleteMany({where:{username:matches}});
    await db.pppoeUser.deleteMany({where:{id:matches}});
    await db.pppoeArea.deleteMany({where:{id:areaId}});
    await db.adminUser.deleteMany({where:{id:adminId}});
    await db.$disconnect();
  }
});
