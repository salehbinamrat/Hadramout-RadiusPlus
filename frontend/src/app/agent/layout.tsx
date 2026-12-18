import type { Metadata, Viewport } from 'next';
import AgentLayoutClient from './AgentLayoutClient';
import { getCompanyInfo } from '@/lib/api/server';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const company = await getCompanyInfo();
  return {
    title: `Agent Portal - ${company?.name || 'حضرموت رايدوس'}`,
    description: 'بوابة الوكيل لإصدار وإدارة الكروت',
    manifest: '/manifest-agent.json',
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: '#465fff',
};

export default function AgentLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <AgentLayoutClient>{children}</AgentLayoutClient>;
}
