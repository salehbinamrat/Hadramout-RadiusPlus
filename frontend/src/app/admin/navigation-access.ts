// The same leaf policy drives the sidebar, title search and direct navigation.
// Backend handlers still decide each operation against the live role and scope.
type Entry = { href?: string; requiredPermission?: string; hiddenFromNavigation?: boolean };
const globalRoutes = [
  '/admin/freeradius', '/admin/ippool', '/admin/management', '/admin/system',
  '/admin/network/vpn-client', '/admin/network/vpn-server', '/admin/network/customers',
  '/admin/settings/cron', '/admin/settings/database', '/admin/settings/cloudflare-tunnel',
  '/admin/notifications', '/admin/push-notifications', '/admin/technicians', '/admin/collectors', '/admin/collector-settlements',
];
const off = ['/admin/tickets', '/admin/kepegawaian/absensi', '/admin/kepegawaian/shift',
  '/admin/kepegawaian/pelacakan', '/admin/kepegawaian/laporan'];
const under = (path: string, base: string) => path === base || path.startsWith(base + '/');
export function retired(path: string) {
  return off.some(base => under(path.split(/[?#]/)[0], base));
}
export function canOpen(item: Entry, grants: string[], global: boolean) {
  if (!item.href || item.hiddenFromNavigation || retired(item.href)) return false;
  const path = item.href.split('?')[0];
  if (!global && globalRoutes.some(base => under(path, base))) return false;
  if (path === '/admin/pppoe/approvals' && !grants.includes('customers.view')) return false;
  if (path === '/admin/settings/cron' && !grants.includes('settings.view')) return false;
  return !item.requiredPermission || grants.includes(item.requiredPermission);
}

export function visibleMenu<T extends Entry & { children?: Entry[] }>(items: T[], grants: string[], global: boolean): T[] {
  const visible: T[] = [];
  for (const item of items) {
    if (item.hiddenFromNavigation) continue;
    if (!item.children) {
      if (canOpen(item, grants, global)) visible.push(item);
      continue;
    }
    // A grouping label is not an extra grant. The WhatsApp group has its
    // own page and its tabs inherit its permission.
    if (item.href && !canOpen(item, grants, global)) continue;
    const children = item.children.filter(child => canOpen(child, grants, global));
    if (children.length) visible.push({ ...item, children });
  }
  return visible;
}

const aliases: Record<string, string> = {
  '/admin/invoices/import': 'invoices.create', '/admin/pppoe/users/new': 'customers.create',
  '/admin/pppoe/customers': 'customers.view', '/admin/isolated-users': 'customers.view',
  '/admin/network/customers': 'network.view', '/admin/network/map': 'network.view',
  '/admin/kepegawaian/karyawan': 'attendance.view', '/admin/kepegawaian/gaji': 'payroll.view',
  '/admin/kepegawaian/kasbon': 'payroll.view', '/admin/sessions': 'sessions.view',
  '/admin/push-notifications': 'notifications.manage', '/admin/settings/isolation': 'settings.view',
  '/admin/settings/isolation/mikrotik': 'settings.view', '/admin/settings/isolation/templates': 'settings.view',
};

export function allowAdminPage(path: string, leaves: Entry[], grants: string[], global: boolean) {
  if (retired(path)) return false;
  if (['/admin/panduan','/admin/auth/two-factor','/admin/login'].includes(path)) return true;
  if (aliases[path]) return canOpen({ href: path, requiredPermission: aliases[path] }, grants, global);
  if (under(path, '/admin/pppoe/users')) return grants.includes('customers.view');
  if (under(path, '/admin/whatsapp')) path = '/admin/settings/whatsapp';
  const entry = leaves.find(leaf => leaf.href === path);
  return !!entry && canOpen(entry, grants, global);
}
