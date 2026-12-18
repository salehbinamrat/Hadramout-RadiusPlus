import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { buildIsolationVars, pickIsolationTemplate, renderIsolationTemplate } from '@/server/services/notifications/isolation-template.service';

import { extractPortalToken } from '@/server/auth/portal-cookie';
import { verifiedIsolationOwner } from '@/lib/isolation-session';

// An isolated device can access the login page, but private invoices require a verified session.
const reply = (body: object, status = 200) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
});
export async function GET(request: NextRequest) {
  try {
    const owner = await verifiedIsolationOwner(extractPortalToken('customer', request.headers), (token, now) => prisma.customerSession.findFirst({
      where: { token, verified: true, expiresAt: { gt: now } },
      select: { userId: true, verified: true, expiresAt: true },
    }));
    if (!owner) return reply({ success: false, error: 'يرجى تسجيل الدخول لعرض الفواتير الخاصة بك.' }, 401);
    const user = await prisma.pppoeUser.findUnique({
      where: { id: owner },
      select: { id: true, username: true, name: true, phone: true, email: true, address: true, customerId: true,
        status: true, expiredAt: true, profile: { select: { name: true, price: true } }, area: { select: { name: true } } },
    });
    if (!user || ['blocked', 'disabled', 'stop', 'stopped'].includes(user.status.toLowerCase())) {
      return reply({ success: false, error: 'الحساب غير متاح.' }, 403);
    }
    if (user.status.toLowerCase() !== 'isolated') {
      return reply({
        success: true,
        isolated: false,
        message: 'الحساب غير معزول'
      });
    }

    const unpaidInvoices = await prisma.invoice.findMany({
      where: {
        userId: user.id,
        status: {
          in: ['PENDING', 'OVERDUE']
        }
      },
      select: {
        id: true,
        invoiceNumber: true,
        amount: true,
        dueDate: true,
        paymentLink: true,
        paymentToken: true,
      },
      orderBy: {
        dueDate: 'asc'
      }
    });

    // Get active payment gateways for the isolated page PG selector
    const activeGateways = await prisma.paymentGateway.findMany({
      where:  { isActive: true },
      select: { provider: true, name: true },
      orderBy: { createdAt: 'asc' },
    });

    // The landing page template chosen in Settings > Isolir > Template. When
    // there is none, the page falls back to its built-in layout.
    let htmlPage: string | null = null;
    try {
      const company = await prisma.company.findFirst({
        select: {
          name: true, phone: true, email: true, baseUrl: true,
          isolationRateLimit: true, isolationHtmlTemplateId: true,
        },
      });
      const tpl = await pickIsolationTemplate('html_page', company?.isolationHtmlTemplateId);
      if (tpl) {
        const baseUrl = (company?.baseUrl || '').replace(/\/+$/, '');
        const paymentLink = unpaidInvoices.find((i) => i.paymentLink)?.paymentLink || `${baseUrl}/customer`;
        const vars = await buildIsolationVars({
          user: { ...user, profileName: user.profile?.name, areaName: (user as any).area?.name ?? null },
          company: company ?? null,
          paymentLink,
          totalUnpaid: unpaidInvoices.reduce((sum, i) => sum + Number(i.amount || 0), 0),
        });
        htmlPage = renderIsolationTemplate(tpl.message, vars, true);
      }
    } catch (e) {
      console.error('[CHECK-ISOLATION] Failed to render landing page template:', e);
    }

    return reply({
      success: true,
      isolated: true,
      htmlPage,
      availableGateways: activeGateways,
      data: {
        username: user.username,
        name: user.name,
        phone: user.phone,
        email: user.email,
        address: (user as any).address ?? null,
        customerId: (user as any).customerId ?? null,
        area: (user as any).area?.name ?? null,
        expiredAt: user.expiredAt,
        profileName: user.profile?.name,
        profilePrice: user.profile?.price ?? null,
        unpaidInvoices: unpaidInvoices
      }
    });
  } catch (error: any) {
    console.error('Check isolation error:', error);
    return reply({
      success: false,
      error: 'تعذر عرض بيانات الحساب.'
    }, 500);
  }
}
