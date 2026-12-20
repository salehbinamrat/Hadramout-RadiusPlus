// Exercise the actual four handlers and the migrated tables. Only authentication
// and nonessential side effects are replaced. No mail transport is used.
import { expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma } from '@/server/db/client';
import { POST as add } from '@/app/api/admin/users/route';
import { PUT as edit } from '@/app/api/admin/users/[id]/route';
import { POST as addTech } from '@/app/api/admin/technicians/route';
import { PATCH as editTech } from '@/app/api/admin/technicians/[id]/route';

vi.mock('server-only', () => ({}));
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: () => ({ authorized: true, userId: 'fixture', session: { user: { id: 'fixture' } } }),
}));
vi.mock('@/server/services/activity-log.service', () => ({ logActivity: vi.fn() }));

const request = (body: object, method = 'POST') => new NextRequest('http://localhost/', {
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

test('multiple blank emails, preservation, explicit clearing and duplicate admin conflict with Prisma', async () => {
  const source = new URL(process.env.DATABASE_URL || 'file:/');
  if (source.hostname !== '127.0.0.1' || source.search || source.pathname !== '/radiusplus_subscriber_payment_lab' ||
      process.env.V24_DISPOSABLE_DB !== 'yes' || process.env.TEST_DATABASE_URL !== source.href) throw Error('Fixture only');
  const key = 'mail' + crypto.randomUUID().slice(0, 8);
  const email = key + '@example.org';
  const base = { name: 'اختبار', password: crypto.randomUUID() };
  const admins = [key + 'a', key + 'b'];
  const techs = [key + 't', key + 's'];
  try {
    for (const [n, username] of admins.entries()) {
      expect((await add(request({ ...base, role: 'VIEWER', username, email: n ? ' ' : undefined }))).status).toBe(200);
    }
    for (const [n, username] of techs.entries()) {
      expect((await addTech(request({ ...base, username, phoneNumber: '71111111' + n, email: n ? '' : null }))).status).toBe(200);
    }
    expect(await prisma.adminUser.count({ where: { username: { in: admins }, email: null } })).toBe(2);
    expect(await prisma.technician.count({ where: { username: { in: techs }, email: null } })).toBe(2);
    const readAdmin = (i: number) => prisma.adminUser.findUniqueOrThrow({ where: { username: admins[i] } });
    const readTech = () => prisma.technician.findFirstOrThrow({ where: { username: techs[0] } });
    const target = (id: string) => ({ params: Promise.resolve({ id }) });
    const admin = target((await readAdmin(0)).id);
    const other = target((await readAdmin(1)).id);
    const tech = target((await readTech()).id);
    for (const change of [{ email: ' ' + email + ' ' }, { isActive: false }]) {
      expect((await edit(request(change, 'PUT'), admin)).status).toBe(200);
      expect((await editTech(request(change, 'PATCH'), tech)).status).toBe(200);
      expect((await readAdmin(0)).email).toBe(email);
      expect((await readTech()).email).toBe(email);
    }
    expect((await edit(request({ email }, 'PUT'), other)).status).toBe(409);
    expect((await readAdmin(1)).email).toBeNull();
    expect((await edit(request({ email: '' }, 'PUT'), admin)).status).toBe(200);
    expect((await editTech(request({ email: null }, 'PATCH'), tech)).status).toBe(200);
    expect((await readAdmin(0)).email).toBeNull();
    expect((await readTech()).email).toBeNull();
  } finally {
    await prisma.technician.deleteMany({ where: { username: { in: techs } } });
    await prisma.adminUser.deleteMany({ where: { username: { in: admins } } });
    await prisma.$disconnect();
  }
});
