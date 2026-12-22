// Translate stable IDs at display time. Older databases retain their original names and grants.
export const permissionGroupsAr: Record<string, string> = {
  CUSTOMERS: 'المشتركون', DASHBOARD: 'لوحة التحكم', USERS: 'حسابات الموظفين',
  INVOICES: 'الفواتير والمدفوعات', REGISTRATIONS: 'طلبات الاشتراك',
  NETWORK: 'الشبكة والراوترات', ANTENNAS: 'الأنتينات اللاسلكية', HOTSPOT: 'الهوتسبوت والكروت',
  REPORTS: 'التقارير والجلسات', KEUANGAN: 'الحسابات المالية', WHATSAPP: 'واتساب',
  NOTIFICATIONS: 'الإشعارات', SETTINGS: 'إعدادات النظام', KEPEGAWAIAN: 'شؤون الموظفين والرواتب',
}

export const permissionNamesAr: Record<string, string> = {
  'dashboard.view': 'عرض لوحة التحكم', 'dashboard.stats': 'عرض الإحصائيات',
  'users.view': 'عرض حسابات الموظفين', 'users.create': 'إضافة حسابات الموظفين',
  'users.edit': 'تعديل حسابات الموظفين', 'users.delete': 'حذف حسابات الموظفين',
  'users.permissions': 'إدارة صلاحيات الموظفين',
  'customers.view': 'عرض المشتركين', 'customers.create': 'إضافة المشتركين',
  'customers.edit': 'تعديل بيانات المشتركين', 'customers.delete': 'حذف المشتركين',
  'customers.isolate': 'عزل المشتركين أو تعليق خدمتهم',
  'invoices.view': 'عرض الفواتير', 'invoices.create': 'إنشاء الفواتير',
  'invoices.edit': 'تعديل الفواتير', 'invoices.delete': 'حذف الفواتير',
  'invoices.approve': 'اعتماد المدفوعات',
  'registrations.view': 'عرض طلبات الاشتراك', 'registrations.approve': 'قبول طلبات الاشتراك',
  'registrations.reject': 'رفض طلبات الاشتراك',
  'network.view': 'عرض مخطط الشبكة', 'network.edit': 'تعديل إعدادات الشبكة',
  'routers.view': 'عرض الراوترات', 'routers.manage': 'إدارة الراوترات',
  'vpn.view': 'عرض إعدادات الشبكة الخاصة', 'vpn.manage': 'إدارة عملاء وخوادم الشبكة الخاصة',
  'antennas.view': 'عرض الأنتينات', 'antennas.create': 'إضافة الأنتينات',
  'antennas.update': 'تعديل بيانات الأنتينات', 'antennas.delete': 'حذف الأنتينات من الإدارة',
  'antennas.monitor': 'مراقبة الأنتينات', 'antennas.diagnostics': 'تشخيص أعطال الأنتينات',
  'antennas.view_stations': 'عرض المحطات المتصلة', 'antennas.manage_alerts': 'إدارة تنبيهات الأنتينات',
  'antennas.reboot': 'إعادة تشغيل الأنتينات', 'antennas.schedule': 'جدولة الصيانة',
  'antennas.configure': 'ضبط إعدادات الأنتينات', 'antennas.backup': 'نسخ إعدادات الأنتينات احتياطيًا',
  'antennas.restore': 'استعادة إعدادات الأنتينات', 'antennas.firmware': 'تحديث البرنامج الثابت',
  'antennas.bulk_actions': 'تنفيذ عمليات جماعية', 'antennas.audit': 'مراجعة سجل عمليات الأنتينات',
  'antennas.manage_credentials': 'إدارة بيانات دخول الأنتينات',
  'hotspot.view': 'عرض باقات الهوتسبوت', 'hotspot.manage': 'إدارة باقات الهوتسبوت',
  'vouchers.view': 'عرض الكروت', 'vouchers.generate': 'إصدار الكروت', 'vouchers.delete': 'حذف الكروت',
  'reports.view': 'عرض التقارير', 'reports.export': 'تصدير التقارير',
  'reports.financial': 'عرض التقارير المالية', 'sessions.view': 'عرض الجلسات النشطة',
  'keuangan.view': 'عرض الحركات المالية', 'keuangan.create': 'تسجيل الحركات المالية',
  'keuangan.edit': 'تعديل الحركات المالية', 'keuangan.delete': 'حذف الحركات المالية',
  'keuangan.categories': 'إدارة تصنيفات الحركات المالية',
  'whatsapp.view': 'عرض إعدادات واتساب', 'whatsapp.send': 'إرسال رسائل واتساب',
  'whatsapp.broadcast': 'إرسال رسائل واتساب جماعية', 'whatsapp.templates': 'إدارة قوالب واتساب',
  'whatsapp.providers': 'إدارة مزوّدي واتساب',
  'notifications.view': 'عرض الإشعارات', 'notifications.manage': 'إدارة الإشعارات',
  'settings.view': 'عرض الإعدادات', 'settings.edit': 'تعديل الإعدادات',
  'settings.company': 'إدارة بيانات المنشأة', 'settings.payment': 'إعداد بوابات الدفع',
  'settings.genieacs': 'إعداد خادم إدارة أجهزة المشتركين', 'settings.cron': 'إدارة المهام المجدولة',
  'attendance.view': 'عرض سجل الحضور', 'attendance.manage': 'إدارة الحضور والانصراف',
  'tracking.view': 'عرض مواقع الموظفين', 'payroll.view': 'عرض كشوف الرواتب',
  'payroll.manage': 'إدارة الرواتب', 'payroll.approve': 'اعتماد الرواتب وإقفالها',
}

export function permissionLabel(key: string, name?: string) {
  return Object.hasOwn(permissionNamesAr, key) ? permissionNamesAr[key] : name || key
}

export function permissionGroup(category: string | undefined, key: string) {
  const id = key.startsWith('antennas.') ? 'ANTENNAS' : (category?.trim() || key.split('.')[0]).toUpperCase()
  return Object.hasOwn(permissionGroupsAr, id) ? permissionGroupsAr[id] : 'صلاحيات أخرى'
}
