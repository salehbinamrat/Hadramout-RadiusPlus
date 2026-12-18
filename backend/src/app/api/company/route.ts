import { yemenMobile } from '@/lib/yemen-phone';
import { NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';
import { setCurrentTimezone } from '@/lib/timezone';

export async function GET() {
  try {
    const authCheck = await requirePermission('settings.view');
    if (!authCheck.authorized) return authCheck.response;
    const _session = authCheck.session;

    const company = await prisma.company.findFirst();
    
    if (!company) {
      return NextResponse.json({
        name: 'حضرموت راديوس',
        email: 'admin@hadramoutradius.com',
        phone: '',
        address: 'حضرموت، اليمن',
        baseUrl: 'http://localhost:3000',
        adminPhone: '',
        timezone: 'Asia/Aden',
        logo: null,
        poweredBy: 'حضرموت راديوس',
        footerAdmin: 'مدعوم بواسطة حضرموت رايدوس',
        footerCustomer: 'مدعوم بواسطة حضرموت رايدوس',
        footerTechnician: 'مدعوم بواسطة حضرموت رايدوس',
        footerAgent: 'مدعوم بواسطة حضرموت رايدوس',
        qrisStaticCode: null,
        qrisMerchantName: null,
        qrisEnabled: false,
        qrisDeviceKey: null,
        qrisDeviceSecret: null,
      });
    }

    // QRIS listener credentials are served only by
    // /api/payment-gateway/qris-mandiri (settings.payment); anyone with
    // settings.view could otherwise settle invoices without paying.
    const { qrisDeviceKey: _key, qrisDeviceSecret: _secret, ...safe } = company;
    return NextResponse.json({ ...safe, qrisDeviceKeySet: !!_key });
  } catch (error) {
    console.error('Error fetching company:', error);
    return NextResponse.json(
      { error: 'Failed to fetch company settings' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const authCheck = await requirePermission('settings.edit');
    if (!authCheck.authorized) return authCheck.response;
    const _session = authCheck.session;

    const data = await request.json();
    data.timezone = 'Asia/Aden';
    for (const field of ['phone', 'adminPhone']) {
      if (data[field] == null) continue;
      if (typeof data[field] === 'string' && !data[field].trim()) { data[field] = ''; continue; }
      const mobile = yemenMobile(data[field]);
      if (!mobile) return NextResponse.json({ error: 'أدخل رقم جوال يمنيًا صحيحًا أو اترك الحقل فارغًا.' }, { status: 400 });
      data[field] = '+' + mobile;
    }
    
    const existingCompany = await prisma.company.findFirst();
    
    let bankAccounts = data.bankAccounts;
    if (bankAccounts && typeof bankAccounts === 'string') {
      try {
        bankAccounts = JSON.parse(bankAccounts);
      } catch (e) {
        console.error('Error parsing bank accounts:', e);
        bankAccounts = [];
      }
    }
    
    // Speedtest server for the customer portal: only http(s) URLs; empty clears it.
    const speedtestUrl: string | null | undefined =
      typeof data.speedtestUrl === 'string'
        ? (/^https?:\/\/\S+$/i.test(data.speedtestUrl.trim()) ? data.speedtestUrl.trim() : null)
        : undefined;

    let company;
    if (existingCompany) {
      company = await prisma.company.update({
        where: { id: existingCompany.id },
        data: {
          name: data.name,
          email: data.email,
          phone: data.phone,
          address: data.address,
          baseUrl: data.baseUrl,
          adminPhone: data.adminPhone,
          logo: data.logo,
          timezone: data.timezone,
          poweredBy: data.poweredBy,
          customerIdPrefix: data.customerIdPrefix ?? null,
          speedtestUrl,
          footerAdmin: data.footerAdmin,
          footerCustomer: data.footerCustomer,
          footerTechnician: data.footerTechnician,
          footerAgent: data.footerAgent,
          bankAccounts: bankAccounts,
          invoiceGenerateDays: data.invoiceGenerateDays ? parseInt(data.invoiceGenerateDays) : undefined,
          qrisStaticCode: data.qrisStaticCode ?? undefined,
          qrisMerchantName: data.qrisMerchantName ?? undefined,
          qrisEnabled: data.qrisEnabled ?? undefined,
          qrisDeviceKey: data.qrisDeviceKey ?? undefined,
          qrisDeviceSecret: data.qrisDeviceSecret ?? undefined,
        },
      });
    } else {
      company = await prisma.company.create({
        data: {
          id: crypto.randomUUID(),
          name: data.name,
          email: data.email,
          phone: data.phone,
          address: data.address,
          baseUrl: data.baseUrl,
          adminPhone: data.adminPhone,
          logo: data.logo,
          timezone: data.timezone,
          poweredBy: data.poweredBy,
          customerIdPrefix: data.customerIdPrefix ?? null,
          speedtestUrl: speedtestUrl ?? null,
          footerAdmin: data.footerAdmin || 'مدعوم بواسطة حضرموت رايدوس',
          footerCustomer: data.footerCustomer || 'مدعوم بواسطة حضرموت رايدوس',
          footerTechnician: data.footerTechnician || 'مدعوم بواسطة حضرموت رايدوس',
          footerAgent: data.footerAgent || 'مدعوم بواسطة حضرموت رايدوس',
          bankAccounts: bankAccounts,
          invoiceGenerateDays: data.invoiceGenerateDays ? parseInt(data.invoiceGenerateDays) : 7,
          qrisStaticCode: data.qrisStaticCode ?? null,
          qrisMerchantName: data.qrisMerchantName ?? null,
          qrisEnabled: data.qrisEnabled ?? false,
          qrisDeviceKey: data.qrisDeviceKey ?? null,
          qrisDeviceSecret: data.qrisDeviceSecret ?? null,
        },
      });
    }
    
    setCurrentTimezone('Asia/Aden');
    const { qrisDeviceKey: _key, qrisDeviceSecret: _secret, ...safe } = company;
    return NextResponse.json({ ...safe, qrisDeviceKeySet: !!_key });
  } catch (error) {
    console.error('تعذر حفظ إعدادات الشبكة');
    return NextResponse.json(
      { error: 'Failed to save company settings' },
      { status: 500 }
    );
  }
}
