import type { Metadata } from 'next';
import AdminClientLayout from './AdminClientLayout';
import { getCompanyInfo } from '@/lib/api/server';
import { displayCompanyName } from '@/lib/hadramout-display-brand';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const company = await getCompanyInfo();
  return {
    title: `لوحة الإدارة - ${displayCompanyName(company?.name)}`,
    manifest: '/manifest-admin.json',
  };
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <AdminClientLayout>{children}</AdminClientLayout>;
}
