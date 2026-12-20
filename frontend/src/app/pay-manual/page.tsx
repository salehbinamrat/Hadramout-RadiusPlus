import ManualInvoice from './ManualInvoice';

export default async function PayManualPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  return <ManualInvoice token={typeof token === 'string' ? token : undefined} />;
}
